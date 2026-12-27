package com.englishflow.content.adapter.jdbc;

import com.englishflow.content.domain.ContentActor;
import com.englishflow.content.domain.ContentIdempotencyKey;
import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ContentPayloadHash;
import com.englishflow.content.domain.PlacementEdition;
import com.englishflow.content.port.ContentIdempotencyPort;
import com.englishflow.content.port.ContentRepository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

import static com.englishflow.content.domain.PlacementEdition.invalid;

/** Local-only immutable draft payloads. Existing V28 rows, public projections and rights are never changed. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix = "content.persistence", name = "mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.placement.local.enabled", havingValue = "true")
public final class JdbcPlacementEditions {
    private static final String TENANT = "platform";
    private static final String SYNTHETIC = "LOCAL_SYNTHETIC";
    private static final Set<String> RELEASED = Set.of("PUBLISHED", "ARCHIVED", "WITHDRAWN");
    private static final Set<String> SAVE_FIELDS =
            Set.of("action", "version", "expectedRevision", "title", "source", "items");
    private static final Set<String> STATE_FIELDS = Set.of("action", "version", "expectedRevision");
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final TransactionTemplate transaction;
    private final ContentRepository repository;
    private final ContentIdempotencyPort idempotency;

    public JdbcPlacementEditions(JdbcTemplate jdbc, ObjectMapper mapper, TransactionTemplate transaction,
                                  ContentRepository repository, ContentIdempotencyPort idempotency) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.transaction = transaction;
        this.repository = repository;
        this.idempotency = idempotency;
    }

    private record Head(long revision, long latest, long active) {}
    private record Edition(long version, long contentId, String title, String status, int count, Object items) {
        PlacementEdition validated() {
            PlacementEdition edition = PlacementEdition.parse(version, contentId, items);
            edition.requireCoverage();
            return edition;
        }

        Map<String, Object> detail() {
            return Map.of("version", version, "title", title, "status", status, "itemCount", count,
                    "source", SYNTHETIC, "items", items);
        }
    }

    public Map<String, Object> workspace(ContentActor actor, Long version) {
        if (!TENANT.equals(actor.tenantId()) || !(actor.canEdit() || actor.canReviewFinal() || actor.canPublish())) {
            throw denied();
        }
        if (version != null && version < 1) throw invalid("version must be positive");
        return transaction.execute(tx -> {
            Head head = head(false);
            List<Map<String, Object>> editions = jdbc.query("""
                    SELECT version_no, title, status, item_count FROM content_placement_edition
                     WHERE tenant_id = ? AND source_code = ? ORDER BY version_no DESC
                    """, (row, index) -> Map.of(
                            "version", row.getLong("version_no"), "title", row.getString("title"),
                            "status", row.getString("status"), "itemCount", row.getInt("item_count")), TENANT, SYNTHETIC);
            Map<String, Object> view = new LinkedHashMap<>();
            view.put("revision", head.revision());
            view.put("activeVersion", head.active());
            view.put("editions", editions);
            if (version != null || head.latest() != 0) {
                view.put("selected", byVersion(version == null ? head.latest() : version).detail());
            }
            return view;
        });
    }

    public Map<String, Object> command(ContentActor actor, String key, Map<String, Object> request) {
        if (!TENANT.equals(actor.tenantId())) throw denied();
        if (request == null || !(request.get("action") instanceof String action)) {
            throw invalid("placement action is required");
        }
        boolean allowed = switch (action) {
            case "SAVE", "SUBMIT" -> actor.canEdit();
            case "APPROVE", "REJECT" -> actor.canReviewFinal() || actor.canEdit() && actor.canPublish();
            case "PUBLISH", "WITHDRAW", "ROLLBACK" -> actor.canPublish();
            default -> throw invalid("unknown placement action");
        };
        // Recheck authority even on replay, before returning a persisted receipt.
        if (!allowed) throw denied();
        if (key == null || key.isBlank() || key.length() < 16 || key.length() > 192) {
            throw ContentOperationException.badRequest("IDEMPOTENCY_KEY_INVALID", "Idempotency-Key is required");
        }
        if (!request.keySet().equals("SAVE".equals(action) ? SAVE_FIELDS : STATE_FIELDS)) {
            throw invalid("unexpected or missing command fields");
        }
        long revision = number(request.get("expectedRevision"));
        long version = number(request.get("version"));
        String keyHash = ContentPayloadHash.sha256(Map.of("key", key));
        String digest = ContentPayloadHash.sha256(request);
        String scope = "placement-edition:" + ContentPayloadHash.sha256(Map.of("actor", actor.subjectId(), "tenant", TENANT));
        return idempotency.executeMap(scope, new ContentIdempotencyKey(keyHash), digest,
                () -> apply(actor, keyHash, digest, request, action, revision, version));
    }

    /** The idempotency adapter opens the transaction. This row serializes approvals and head changes across JVMs. */
    private Map<String, Object> apply(ContentActor actor, String keyHash, String digest,
                                      Map<String, Object> request, String action, long revision, long version) {
        Head current = head(true);
        if (revision != current.revision()) {
            throw ContentOperationException.conflict("PLACEMENT_EDITION_STALE", "workspace changed, refresh before editing");
        }
        long latest = current.latest();
        long active = current.active();
        String status;
        if ("SAVE".equals(action)) {
            if (version != 0) byVersion(version);
            latest++;
            appendDraft(request, latest, version);
            version = latest;
            status = "DRAFT";
        } else {
            Edition target = byVersion(version);
            status = switch (action) {
                case "SUBMIT" -> transition(target, "DRAFT", "SUBMITTED");
                case "APPROVE" -> transition(target, "SUBMITTED", "APPROVED");
                case "REJECT" -> transition(target, "SUBMITTED", "REJECTED");
                case "PUBLISH" -> transition(target, "APPROVED", "PUBLISHED");
                case "ROLLBACK" -> transition(target, "ARCHIVED", "PUBLISHED");
                case "WITHDRAW" -> transition(target, "PUBLISHED", "WITHDRAWN");
                default -> throw invalid("invalid action");
            };
            if ("PUBLISHED".equals(status)) {
                if (active > 0) change(active, "PUBLISHED", "ARCHIVED");
                active = version;
            } else if ("WITHDRAWN".equals(status)) {
                if (active != version) throw conflict();
                active = 0;
            }
            change(version, target.status(), status);
        }
        if (jdbc.update("""
                UPDATE content_placement_workspace SET revision = ?, latest_version = ?, active_version = ?
                 WHERE tenant_id = ? AND revision = ?
                """, revision + 1, latest, active, TENANT, revision) != 1) throw conflict();
        jdbc.update("""
                INSERT INTO content_placement_action
                   (tenant_id, revision, actor_id, request_key_hash, request_hash, operation, version_no, active_version, result_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, TENANT, revision + 1, actor.subjectId(), keyHash, digest, action, version, active, status);
        return Map.of("revision", revision + 1, "version", version, "activeVersion", active, "status", status);
    }

    private void appendDraft(Map<String, Object> request, long version, long parent) {
        if (!(request.get("title") instanceof String title) || title.isBlank() || title.length() > 160
                || !SYNTHETIC.equals(request.get("source"))) {
            throw invalid("a title and local synthetic source are required");
        }
        long contentId = repository.nextVersionId().value();
        PlacementEdition edition = PlacementEdition.parse(version, contentId, request.get("items"));
        Map<String, Object> payload = Map.of("items", request.get("items"));
        jdbc.update("""
                INSERT INTO content_placement_edition
                    (tenant_id, version_no, parent_version, content_version_id, title, source_code, status,
                     item_count, items_payload, payload_hash)
                VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?)
                """, TENANT, version, parent, contentId, title, SYNTHETIC, edition.questions().size(),
                JdbcContentJson.write(mapper, payload, "placement draft cannot be encoded"), ContentPayloadHash.sha256(payload));
    }

    private static String transition(Edition target, String expected, String next) {
        if (!expected.equals(target.status())) throw conflict();
        if (!"REJECTED".equals(next) && !"WITHDRAWN".equals(next)) target.validated();
        return next;
    }

    private void change(long version, String expected, String next) {
        if (jdbc.update("""
                UPDATE content_placement_edition SET status = ?
                 WHERE tenant_id = ? AND version_no = ? AND source_code = ? AND status = ?
                """, next, TENANT, version, SYNTHETIC, expected) != 1) throw conflict();
    }

    public Optional<PlacementEdition> active() {
        return transaction.execute(tx -> {
            long version = head(false).active();
            if (version == 0) return Optional.empty();
            Edition edition = byVersion(version);
            if (!"PUBLISHED".equals(edition.status())) throw damaged();
            return Optional.of(edition.validated());
        });
    }

    public PlacementEdition forItem(long itemId) {
        Edition edition = byVersion(PlacementEdition.versionFor(itemId));
        if (!RELEASED.contains(edition.status())) throw missing();
        return edition.validated();
    }

    /** Archiving and withdrawal affect new draws. A previously pinned session remains gradable. */
    public PlacementEdition forContent(long contentVersionId) {
        Edition edition = jdbc.query("""
                SELECT * FROM content_placement_edition
                 WHERE tenant_id = ? AND content_version_id = ? AND source_code = ?
                """, this::read, TENANT, contentVersionId, SYNTHETIC).stream().findFirst().orElseThrow(JdbcPlacementEditions::missing);
        if (!RELEASED.contains(edition.status())) throw missing();
        return edition.validated();
    }

    private Head head(boolean lock) {
        return jdbc.query("SELECT revision, latest_version, active_version FROM content_placement_workspace "
                + "WHERE tenant_id = ?" + (lock ? " FOR UPDATE" : ""),
                (row, index) -> new Head(row.getLong("revision"), row.getLong("latest_version"), row.getLong("active_version")),
                TENANT).stream().findFirst().orElseThrow(JdbcPlacementEditions::damaged);
    }

    private Edition byVersion(long version) {
        return jdbc.query("""
                SELECT * FROM content_placement_edition
                 WHERE tenant_id = ? AND version_no = ? AND source_code = ?
                """, this::read, TENANT, version, SYNTHETIC).stream().findFirst().orElseThrow(JdbcPlacementEditions::missing);
    }

    private Edition read(ResultSet row, int index) throws SQLException {
        Map<String, Object> payload = JdbcContentJson.readMap(mapper, row.getString("items_payload"),
                "placement edition cannot be read");
        if (!ContentPayloadHash.sha256(payload).equals(row.getString("payload_hash"))
                || !(payload.get("items") instanceof List<?> items) || items.size() != row.getInt("item_count")) {
            throw damaged();
        }
        return new Edition(row.getLong("version_no"), row.getLong("content_version_id"), row.getString("title"),
                row.getString("status"), items.size(), items);
    }

    private static long number(Object value) {
        if ((value instanceof Integer || value instanceof Long) && ((Number) value).longValue() >= 0) {
            return ((Number) value).longValue();
        }
        throw invalid("expected a non-negative integer");
    }

    private static ContentOperationException denied() {
        return ContentOperationException.forbidden("PLACEMENT_EDITION_DENIED", "placement editor authority required");
    }

    private static ContentOperationException missing() {
        return ContentOperationException.notFound("PLACEMENT_EDITION_NOT_FOUND", "placement edition unavailable");
    }

    private static ContentOperationException conflict() {
        return ContentOperationException.conflict("PLACEMENT_EDITION_CONFLICT", "action is not valid for this edition");
    }

    private static ContentOperationException damaged() {
        return ContentOperationException.unavailable("PLACEMENT_EDITION_DAMAGED", "placement edition failed validation");
    }
}
