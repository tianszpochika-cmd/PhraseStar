package com.englishflow.content.adapter.jdbc;

import com.englishflow.content.domain.ContentItem;
import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ReviewTrail;
import com.englishflow.content.domain.ItemAvailability;
import com.englishflow.content.port.ContentItemRepository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import tools.jackson.databind.ObjectMapper;

/** Content-service-owned MySQL item store. It never reads or writes another service schema. */
public final class JdbcContentItemRepository implements ContentItemRepository {

    private static final String COLUMNS = """
            item_id, tenant_id, pack_code, kind, stem, availability, state_version,
            created_by, updated_by, first_reviewer, final_reviewer, publisher,
            source_code, license_code, fields_json, created_at, updated_at,
            submitted_by, last_review_decision, last_review_note, last_reviewer, last_reviewed_at,
            revision_of_live
            """;

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final TransactionTemplate transaction;

    public JdbcContentItemRepository(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.transaction = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
    }

    @Override
    public Optional<ContentItem> findById(String itemId) {
        List<ContentItem> rows = jdbc.query(
                "SELECT " + COLUMNS + " FROM content_item WHERE item_id = ?",
                (resultSet, row) -> mapItem(resultSet), itemId);
        return rows.stream().findFirst();
    }

    @Override
    public List<ContentItem> search(String packCode, String kind, String query, ItemAvailability availability,
            int limit, String afterItemId) {
        StringBuilder sql = new StringBuilder("SELECT ").append(COLUMNS)
                .append(" FROM content_item WHERE tenant_id = 'platform' AND pack_code = ?");
        List<Object> args = new ArrayList<>();
        args.add(packCode);
        if (kind != null && !kind.isBlank()) {
            sql.append(" AND kind = ?");
            args.add(kind.trim().toUpperCase());
        }
        if (query != null && !query.isBlank()) {
            sql.append(" AND stem LIKE ? ESCAPE '\\\\'");
            args.add("%" + escapeLike(query.trim()) + "%");
        }
        if (availability != null) {
            sql.append(" AND availability = ?");
            args.add(availability.name());
        }
        if (afterItemId != null && !afterItemId.isBlank()) {
            sql.append(" AND item_id > ?");
            args.add(afterItemId);
        }
        sql.append(" ORDER BY item_id LIMIT ?");
        args.add(Math.max(1, Math.min(limit, 100)));
        return jdbc.query(sql.toString(), (resultSet, row) -> mapItem(resultSet), args.toArray());
    }

    private static String escapeLike(String value) {
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    @Override
    public void save(ContentItem item) {
        // Joins the command transaction. Direct repository callers also get
        // atomic lifecycle, review trail and immutable revision writes.
        try {
            transaction.executeWithoutResult(status -> persist(item));
        } catch (DuplicateKeyException raced) {
            throw stale();
        }
        item.persisted();
    }

    private void persist(ContentItem item) {
        String json = JdbcContentJson.write(mapper, item.fields(), "item fields cannot be serialized");
        ReviewTrail trail = item.trail();
        if (item.storedVersion() == 0) {
            jdbc.update("""
                    INSERT INTO content_item
                        (item_id, tenant_id, pack_code, kind, stem, availability, state_version,
                         created_by, updated_by, first_reviewer, final_reviewer, publisher,
                         source_code, license_code, fields_json, created_at, updated_at,
                         submitted_by, last_review_decision, last_review_note, last_reviewer,
                         last_reviewed_at, revision_of_live)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    item.itemId(), item.tenantId(), item.packCode(), item.kind(), item.stem(),
                    item.availability().name(), item.stateVersion(), item.createdBy(), item.updatedBy(),
                    item.firstReviewer(), item.finalReviewer(), item.publisher(), item.sourceCode(), item.licenseCode(),
                    json, JdbcContentJson.timestamp(item.createdAt()), JdbcContentJson.timestamp(item.updatedAt()),
                    trail.submittedBy(), trail.lastDecision(), trail.lastNote(), trail.lastReviewer(),
                    JdbcContentJson.timestamp(trail.lastReviewedAt()), trail.revisionOfLive() ? 1 : 0);
        } else {
            if (item.stateVersion() <= item.storedVersion()) throw stale();
            int count = jdbc.update("""
                    UPDATE content_item
                       SET stem=?, availability=?, state_version=?, updated_by=?, first_reviewer=?, final_reviewer=?,
                           publisher=?, fields_json=?, updated_at=?, submitted_by=?, last_review_decision=?,
                           last_review_note=?, last_reviewer=?, last_reviewed_at=?, revision_of_live=?
                     WHERE tenant_id=? AND pack_code=? AND item_id=? AND kind=? AND state_version=?
                    """,
                    item.stem(), item.availability().name(), item.stateVersion(), item.updatedBy(),
                    item.firstReviewer(), item.finalReviewer(), item.publisher(), json, JdbcContentJson.timestamp(item.updatedAt()),
                    trail.submittedBy(), trail.lastDecision(), trail.lastNote(), trail.lastReviewer(),
                    JdbcContentJson.timestamp(trail.lastReviewedAt()), trail.revisionOfLive() ? 1 : 0,
                    item.tenantId(), item.packCode(), item.itemId(), item.kind(), item.storedVersion());
            if (count != 1) throw stale();
        }
        if (!ContentItem.PHONETIC_KINDS.contains(item.kind())) {
            int recorded = jdbc.update("""
                    INSERT INTO content_item_revision
                        (tenant_id,pack_code,item_id,state_version,kind,availability,stem,fields_json,updated_at)
                    SELECT tenant_id,pack_code,item_id,state_version,kind,availability,stem,fields_json,updated_at
                      FROM content_item WHERE tenant_id=? AND pack_code=? AND item_id=? AND state_version=?
                    """, item.tenantId(), item.packCode(), item.itemId(), item.stateVersion());
            if (recorded != 1) throw stale();
        }
    }

    private static ContentOperationException stale() {
        return ContentOperationException.conflict("ITEM_VERSION_CONFLICT", "the item changed after it was opened");
    }

    static ReviewTrail readTrail(ResultSet resultSet) throws SQLException {
        return new ReviewTrail(
                resultSet.getString("submitted_by"), resultSet.getString("last_review_decision"),
                resultSet.getString("last_review_note"), resultSet.getString("last_reviewer"),
                JdbcContentJson.instant(resultSet, "last_reviewed_at"), resultSet.getInt("revision_of_live") == 1);
    }

    private ContentItem mapItem(ResultSet resultSet) throws SQLException {
        return new ContentItem(
                resultSet.getString("item_id"), resultSet.getString("tenant_id"),
                resultSet.getString("pack_code"), resultSet.getString("kind"),
                resultSet.getString("stem"), ItemAvailability.parse(resultSet.getString("availability")),
                resultSet.getLong("state_version"), resultSet.getString("created_by"),
                resultSet.getString("updated_by"), resultSet.getString("first_reviewer"),
                resultSet.getString("final_reviewer"), resultSet.getString("publisher"),
                resultSet.getString("source_code"), resultSet.getString("license_code"),
                readFields(resultSet.getString("fields_json")),
                JdbcContentJson.instant(resultSet, "created_at"), JdbcContentJson.instant(resultSet, "updated_at"))
                .restoreTrail(JdbcLexemeRepository.readTrail(resultSet));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> readFields(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        try {
            Object value = mapper.readValue(json, Map.class);
            if (value instanceof Map<?, ?> map) {
                Map<String, Object> result = new LinkedHashMap<>();
                for (Map.Entry<?, ?> entry : map.entrySet()) {
                    result.put(String.valueOf(entry.getKey()), entry.getValue());
                }
                return result;
            }
            throw new IllegalArgumentException("item fields JSON is not an object");
        } catch (Exception exception) {
            throw ContentOperationException.unavailable("ITEM_FACT_CORRUPT", "stored item fields cannot be read");
        }
    }
}
