package com.englishflow.assessment.adapter.jdbc;

import com.englishflow.assessment.domain.LocalSkillMaterials;
import com.englishflow.assessment.domain.PracticeCompletion;
import com.englishflow.assessment.adapter.content.HttpLocalSkillMaterials;
import com.englishflow.assessment.domain.LocalSkillProgress;
import com.englishflow.assessment.domain.LocalSkillRepairs;
import com.englishflow.assessment.domain.SafePayloads;
import com.englishflow.assessment.port.AssessmentOutboxPort;
import com.englishflow.assessment.port.AssessmentOutboxPort.AssessmentOutboxEvent;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** The verified subject owns one active exam and an immutable sequence of synthetic training results. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = {"assessment.local.skills.enabled", "assessment.persistence.enabled"}, havingValue = "true")
public final class JdbcLocalSkills {
    private static final String TENANT = "platform";
    private static final String OPERATION = "LOCAL_SKILLS_V1";
    private static final int LIMIT_MS = 180_000;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final LocalSkillRepairClock repairClock;
    private final AssessmentOutboxPort outbox;
    private final Supplier<LocalSkillMaterials> materials;
    private final Supplier<LocalSkillRepairs> repairs;
    private final TransactionTemplate transaction;
    private final LocalPracticeJournal journal;

    @org.springframework.beans.factory.annotation.Autowired
    public JdbcLocalSkills(JdbcTemplate jdbc, ObjectMapper mapper, Clock clock, AssessmentOutboxPort outbox,
                           HttpLocalSkillMaterials materials, Environment env) {
        this(jdbc,mapper,clock,outbox,materials,materials::repairs,env);
    }

    public JdbcLocalSkills(JdbcTemplate jdbc, ObjectMapper mapper, Clock clock, AssessmentOutboxPort outbox,
                           Supplier<LocalSkillMaterials> materials) {
        this(jdbc,mapper,clock,outbox,materials,() -> { throw unavailable(); });
    }

    public JdbcLocalSkills(JdbcTemplate jdbc, ObjectMapper mapper, Clock clock, AssessmentOutboxPort outbox,
                           Supplier<LocalSkillMaterials> materials,Supplier<LocalSkillRepairs> repairs) {
        this(jdbc,mapper,clock,outbox,materials,repairs,null);
    }

    public JdbcLocalSkills(JdbcTemplate jdbc, ObjectMapper mapper, Clock clock, AssessmentOutboxPort outbox,
                           Supplier<LocalSkillMaterials> materials,Supplier<LocalSkillRepairs> repairs, Environment env) {
        this(jdbc,mapper,clock,outbox,materials,repairs,env,
                materials instanceof HttpLocalSkillMaterials http
                        ? new LocalPracticeJournal(jdbc,mapper,http::practice,http::phonetics) : null);
    }

    JdbcLocalSkills(JdbcTemplate jdbc,ObjectMapper mapper,Clock clock,AssessmentOutboxPort outbox,
                    Supplier<LocalSkillMaterials> materials,Supplier<LocalSkillRepairs> repairs,
                    Environment env,LocalPracticeJournal journal) {
        this.journal=journal;
        this.repairClock = LocalSkillRepairClock.configure(env);
        this.repairs=repairs;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.clock = clock;
        this.outbox = outbox;
        this.materials = materials;
        this.transaction = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
    }

    private record State(long revision, boolean unlocked, String id, String paper, String digest, Long deadline,
                         Integer pausedMs, List<Integer> selections) {
        boolean running() { return deadline != null; }
        boolean expired(long now) { return running() && now >= deadline; }
        long remaining(long now) { return running() ? Math.clamp(deadline - now, 0L, LIMIT_MS) : pausedMs; }

        void checkPin(LocalSkillMaterials source) {
            if (id == null || !source.digest().equals(digest) || !source.papers().containsKey(paper)) {
                throw unavailable();
            }
        }
    }

    public Map<String,Object> read(String subject) {
        return transaction.execute(tx -> {
            State state = state(subject, false);
            if (state == null) return Map.of("revision",0L, "unlocked",false, "history",List.of());
            Map<String,Object> view = new LinkedHashMap<>();
            view.put("revision",state.revision);
            view.put("unlocked",state.unlocked);
            view.put("history",jdbc.query("""
                    SELECT result_json FROM assessment_local_skill_attempt WHERE tenant_id=? AND principal_id=?
                       AND activity NOT IN ('REPAIR','REPEAT','SHADOW')
                     ORDER BY revision DESC LIMIT 20
                    """, (row, index) -> {
                var result = object(row.getString("result_json"));
                result.remove("answered");
                result.remove("materialPin");
                if (state.paper != null && state.paper.equals(result.get("activity"))) result.remove("review");
                return result;
            },TENANT,subject));
            var speaking=jdbc.query("""
                    SELECT result_json FROM assessment_local_skill_attempt WHERE tenant_id=? AND principal_id=?
                       AND activity IN ('REPEAT','SHADOW') AND material_version=?
                     ORDER BY revision DESC LIMIT 20
                    """,(row,n)->{
                var entry=object(row.getString("result_json"));
                if (!LocalSkillProgress.isReflection(entry)) throw unavailable();
                return entry;
            },TENANT,subject,LocalSkillMaterials.VERSION);
            if (!speaking.isEmpty()) view.put("speaking",speaking);
            if (state.id != null) {
                LocalSkillMaterials source = materials.get();
                state.checkPin(source);
                view.put("active", Map.of(
                        "attemptId",state.id,"paper",state.paper,"status",state.running() ? "RUNNING" : "PAUSED",
                        "remainingMs",state.remaining(clock.millis()),"selections",state.selections,
                        "questions",source.papers().get(state.paper).stream().map(LocalSkillMaterials.Rule::visible).toList()));
            }
            return view;
        });
    }

    public Map<String,Object> progress(String subject) {
        return transaction.execute(tx -> {
            State state=state(subject,false);
            var data=project(subject).view(repairNow(subject),state==null ? null : state.paper);
            return Map.of("revision",state==null ? 0L : state.revision,"unlocked",state!=null && state.unlocked,
                    "history",List.of(),"progress",data);
        });
    }

    public Map<String,Object> practice(String subject,String courseCode) {
        if(journal==null) throw unavailable();
        return transaction.execute(tx->{
            var view=new LinkedHashMap<>(read(subject));
            if(view.containsKey("active")) throw conflict();
            view.put("practice",journal.view(subject,courseCode));
            return view;
        });
    }

    private long repairNow(String subject) {
        long now=clock.millis();
        if (!repairClock.includes(subject)) return now;
        long simulated=repairClock.now(subject,now);
        // Even after a process restart, never accept a simulated date preceding
        // the last committed correction for this identity.
        Long latest=jdbc.queryForObject("""
                SELECT MAX(completed_ms) FROM assessment_local_skill_attempt
                 WHERE tenant_id=? AND principal_id=? AND activity='REPAIR'
                """,Long.class,TENANT,subject);
        if (latest!=null && simulated<latest) throw unavailable();
        return simulated;
    }

    private LocalSkillProgress project(String subject) {
        var progress=new LocalSkillProgress(repairs.get());
        try {
            jdbc.query("""
                    SELECT revision,attempt_id,activity,completed_ms,result_json
                      FROM assessment_local_skill_attempt WHERE tenant_id=? AND principal_id=? AND material_version=?
                     ORDER BY revision
                    """,(org.springframework.jdbc.core.RowCallbackHandler) row -> progress.accept(row.getLong(1),
                            row.getString(2),row.getString(3),row.getLong(4),object(row.getString(5))),
                    TENANT,subject,LocalSkillMaterials.VERSION);
            return progress;
        } catch (IllegalArgumentException invalid) { throw unavailable(); }
    }

    public Map<String,Object> command(String subject, String key, Map<String,Object> input) {
        if (key == null || key.isBlank() || key.length() < 16 || key.length() > 192) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"invalid idempotency key");
        }
        String action = validate(input);
        String digest = SafePayloads.digest(input);
        String keyHash = SafePayloads.digest(key);
        return transaction.execute(tx -> {
            // Serialize all state changes and receipt reservations per owner, including first use.
            jdbc.update("""
                    INSERT INTO assessment_local_skill_state (tenant_id,principal_id) VALUES (?,?)
                    ON DUPLICATE KEY UPDATE revision=revision
                    """,TENANT,subject);
            State state = state(subject,true);
            if (state == null) throw unavailable();
            var receipts = jdbc.query("""
                    SELECT request_digest,response_json FROM assessment_idempotency
                     WHERE tenant_id=? AND subject_id=? AND operation=? AND idempotency_key=? FOR UPDATE
                    """,(row,index) -> {
                if (!digest.equals(row.getString("request_digest"))) throw conflict();
                return object(row.getString("response_json"));
            },TENANT,subject,OPERATION,keyHash);
            if (!receipts.isEmpty()) return receipts.getFirst();
            if (number(input.get("expectedRevision"), Long.MAX_VALUE) != state.revision) throw conflict();
            String attemptId = execute(subject,state,action,input);
            Map<String,Object> receipt = Map.of("attemptId",attemptId,"revision",state.revision + 1);
            jdbc.update("""
                    INSERT INTO assessment_idempotency
                      (tenant_id,subject_id,operation,idempotency_key,request_digest,response_json,created_at)
                    VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP(6))
                    """,TENANT,subject,OPERATION,keyHash,digest,mapper.writeValueAsString(receipt));
            return receipt;
        });
    }

    private String execute(String subject, State state, String action, Map<String,Object> input) {
        if(LocalPracticeJournal.COMMANDS.contains(action)) {
            if(journal==null) throw unavailable();
            if(state.id!=null) throw conflict();
            String id=newId();
            journal.apply(subject,state.revision+1,clock.millis(),id,action,input);
            save(subject,new State(state.revision+1,state.unlocked,null,null,null,null,null,null));
            return id;
        }
        if ("REPAIR".equals(action)) {
            if (state.id!=null) throw conflict();
            long at=repairNow(subject);
            var value=project(subject).repair((String)input.get("paper"),(int)number(input.get("question"),3),
                    (String)input.get("variantRef"),(int)number(input.get("option"),2),at);
            if (value==null) throw conflict();
            String id=newId();
            record(subject,state.revision+1,id,action,at,value);
            save(subject,new State(state.revision+1,state.unlocked,null,null,null,null,null,null));
            return id;
        }
        if ("START".equals(action)) {
            if (state.id != null || "checkpoint".equals(input.get("paper")) && !state.unlocked) throw conflict();
            var source = materials.get();
            String id = newId();
            save(subject,new State(state.revision+1,state.unlocked,id,(String) input.get("paper"),
                    source.digest(),clock.millis() + LIMIT_MS,null,List.of(-1,-1,-1,-1)));
            return id;
        }
        boolean speaking="REPEAT".equals(action) || "SHADOW".equals(action);
        if (speaking || "DICTATION".equals(action) || "WRITING".equals(action)) {
            if (speaking && state.id != null) throw conflict();
            var source = materials.get();
            int index = (int) number(input.get("exerciseIndex"),2);
            String id = newId();
            Map<String,Object> result = new LinkedHashMap<>();
            result.put("exerciseIndex",index);
            if (speaking) {
                if (index>=source.dictation().size() || !LocalSkillMaterials.VERSION.equals(source.version())) throw unavailable();
            } else result.put("matched",source.matches(action,index,(String)input.get("text")));
            if (speaking || "WRITING".equals(action)) result.put("reflection",input.get("reflection"));
            record(subject,state.revision+1,id,action,clock.millis(),result);
            save(subject,new State(state.revision+1,state.unlocked,state.id,state.paper,state.digest,
                    state.deadline,state.pausedMs,state.selections));
            return id;
        }
        if (state.id == null || !state.id.equals(input.get("attemptId"))) throw conflict();
        long now = clock.millis();
        if (state.expired(now) || "SUBMIT".equals(action)) {
            if (!state.running()) throw conflict();
            finish(subject,state,now,materials.get());
        } else if ("RESUME".equals(action)) {
            if (state.running()) throw conflict();
            save(subject,new State(state.revision+1,state.unlocked,state.id,state.paper,state.digest,
                    now + state.pausedMs,null,state.selections));
        } else {
            if (!state.running()) throw conflict();
            var choices = new ArrayList<>(state.selections);
            boolean pause = "PAUSE".equals(action);
            if (!pause) choices.set((int) number(input.get("question"),3),(int) number(input.get("option"),2));
            save(subject,new State(state.revision+1,state.unlocked,state.id,state.paper,state.digest,
                    pause ? null : state.deadline,pause ? (int)state.remaining(now) : null,choices));
        }
        return state.id;
    }

    /** The same guarded transition handles explicit submission, late traffic and scheduled expiry. */
    private void finish(String subject, State state, long now, LocalSkillMaterials source) {
        state.checkPin(source);
        Map<String,Object> result = new LinkedHashMap<>(source.grade(state.paper,state.selections));
        boolean expired = state.expired(now);
        result.put("expired",expired);
        result.put("answered",state.selections.stream().map(option -> option>=0 ? "1" : "0")
                .collect(java.util.stream.Collectors.joining()));
        result.put("materialPin",state.digest);
        record(subject,state.revision+1,state.id,state.paper,expired ? state.deadline : now,result);
        boolean unlock = state.unlocked || qualifies(state.paper,result);
        save(subject,new State(state.revision+1,unlock,null,null,null,null,null,null));
    }

    private static boolean qualifies(String paper,Map<String,Object> receipt) {
        return ("CET4".equals(paper) || "CET6".equals(paper))
                && Boolean.FALSE.equals(receipt.get("expired"))
                && Integer.valueOf(4).equals(receipt.get("total"))
                && receipt.get("correct") instanceof Integer score && score>=3 && score<=4;
    }

    public void settleExpired() {
        var due = jdbc.queryForList("""
                SELECT principal_id FROM assessment_local_skill_state WHERE tenant_id=? AND deadline_ms <= ?
                 ORDER BY deadline_ms LIMIT 50
                """,String.class,TENANT,clock.millis());
        if (due.isEmpty()) return;
        var source = materials.get();
        for (String subject : due) {
            transaction.executeWithoutResult(tx -> {
                State state = state(subject,true);
                long now = clock.millis();
                if (state != null && state.expired(now)) finish(subject,state,now,source);
            });
        }
    }

    private void record(String owner, long revision, String id, String activity, long completed, Map<String,Object> result) {
        result.put("attemptId",id);
        result.put("activity",activity);
        result.put("completedAt",completed);
        result.put("materialVersion",LocalSkillMaterials.VERSION);
        jdbc.update("""
                INSERT INTO assessment_local_skill_attempt
                    (tenant_id,principal_id,attempt_id,material_version,activity,completed_ms,revision,result_json)
                VALUES (?,?,?,?,?,?,?,?)
                """,TENANT,owner,id,LocalSkillMaterials.VERSION,activity,completed,revision,mapper.writeValueAsString(result));
        // ADR-0035: recorded locally. Never project self-assessed writing into mastery or official scores.
        if (result.get("correct") instanceof Integer correct) {
            String bucket = correct == 4 ? "FULL" : correct == 0 ? "ZERO" : "PARTIAL";
            outbox.append(new AssessmentOutboxEvent(UUID.randomUUID(),PracticeCompletion.EVENT,"assessment_session",
                    id,TENANT,owner,UUID.randomUUID().toString(),UUID.randomUUID().toString().replace("-",""),
                    "learning.event.v1",1,PracticeCompletion.dedupeKey(id),Map.of("sessionId",id,"attemptId",id,
                    "scoreBucket",bucket,"rewardVisible",PracticeCompletion.rewardVisible()),Instant.ofEpochMilli(completed)));
        }
    }

    private void save(String subject, State state) {
        if (jdbc.update("""
                UPDATE assessment_local_skill_state
                   SET revision=?,checkpoint_unlocked=?,attempt_id=?,paper=?,material_digest=?,deadline_ms=?,
                       paused_remaining_ms=?,selections=?
                 WHERE tenant_id=? AND principal_id=? AND revision=?
                """,state.revision,state.unlocked,state.id,state.paper,state.digest,state.deadline,state.pausedMs,
                state.selections == null ? null : mapper.writeValueAsString(state.selections),
                TENANT,subject,state.revision-1) != 1) throw conflict();
    }

    private State state(String subject, boolean lock) {
        State value = jdbc.query("SELECT * FROM assessment_local_skill_state WHERE tenant_id=? AND principal_id=?"
                        + (lock ? " FOR UPDATE" : ""), this::decode,TENANT,subject)
                .stream().findFirst().orElse(null);
        if (value==null || !value.unlocked || earnedCheckpoint(subject,value.revision)) return value;
        // V15 used to cache a passing timeout as an unlock. Preserve every
        // receipt and any active round. A normal subsequent save fixes the bit.
        return new State(value.revision,false,value.id,value.paper,value.digest,value.deadline,value.pausedMs,value.selections);
    }

    private boolean earnedCheckpoint(String subject,long revision) {
        // A valid score may predate the twenty most recent history entries.
        return Boolean.TRUE.equals(jdbc.query("""
                SELECT attempt_id,activity,result_json FROM assessment_local_skill_attempt
                 WHERE tenant_id=? AND principal_id=? AND material_version=?
                   AND revision<=? AND activity IN ('CET4','CET6')
                 ORDER BY revision DESC
                """, rows -> {
            while (rows.next()) {
                var receipt=object(rows.getString("result_json"));
                String paper=rows.getString("activity");
                if (rows.getString("attempt_id").equals(receipt.get("attemptId"))
                        && paper.equals(receipt.get("activity"))
                        && LocalSkillMaterials.VERSION.equals(receipt.get("materialVersion"))
                        && qualifies(paper,receipt)) return true;
            }
            return false;
        }, TENANT,subject,LocalSkillMaterials.VERSION,revision));
    }

    private State decode(ResultSet row,int index) throws SQLException {
        List<Integer> choices = null;
        if (row.getString("selections") != null) {
            if (!(mapper.readValue(row.getString("selections"),Object.class) instanceof List<?> values)
                    || values.size() != 4 || !values.stream().allMatch(v -> v instanceof Integer n && n >= -1 && n <= 2)) {
                throw unavailable();
            }
            choices = values.stream().map(Integer.class::cast).toList();
        }
        return new State(row.getLong("revision"),row.getBoolean("checkpoint_unlocked"),row.getString("attempt_id"),
                row.getString("paper"),row.getString("material_digest"),row.getObject("deadline_ms",Long.class),
                row.getObject("paused_remaining_ms",Integer.class),choices);
    }

    private Map<String,Object> object(String json) {
        return mapper.readValue(json,new tools.jackson.core.type.TypeReference<LinkedHashMap<String,Object>>() {});
    }

    private static String validate(Map<String,Object> input) {
        if (input == null || !(input.get("action") instanceof String action)) throw invalid();
        number(input.get("expectedRevision"),Long.MAX_VALUE);
        var fields = switch (action) {
            case "DICTATION" -> Set.of("action","expectedRevision","exerciseIndex","text");
            case "WRITING" -> Set.of("action","expectedRevision","exerciseIndex","text","reflection");
            case "REPEAT","SHADOW" -> Set.of("action","expectedRevision","exerciseIndex","reflection");
            case "START" -> Set.of("action","expectedRevision","paper");
            case "REPAIR" -> Set.of("action","expectedRevision","paper","question","option","variantRef");
            case "CHOOSE" -> Set.of("action","expectedRevision","attemptId","question","option");
            case "SUBMIT","PAUSE","RESUME" -> Set.of("action","expectedRevision","attemptId");
            default -> LocalPracticeJournal.fields(action);
        };
        if (!fields.equals(input.keySet())) throw invalid();
        if(LocalPracticeJournal.COMMANDS.contains(action)) LocalPracticeJournal.validate(action,input);
        if (fields.contains("variantRef") && (!(input.get("variantRef") instanceof String pin)
                || !pin.matches("[a-f0-9]{64}"))) throw invalid();
        if (fields.contains("exerciseIndex")) number(input.get("exerciseIndex"),2);
        if (fields.contains("text")) {
            if (!(input.get("text") instanceof String text) || text.isBlank() || text.length() > 1000) throw invalid();
        }
        if (fields.contains("reflection") && !Set.of("again","done").contains(String.valueOf(input.get("reflection")))) throw invalid();
        if (fields.contains("attemptId") && (!(input.get("attemptId") instanceof String id) || !id.matches("skill_[0-9a-f]{32}"))) throw invalid();
        if (fields.contains("paper") && !Set.of("CET4","CET6","checkpoint").contains(String.valueOf(input.get("paper")))) throw invalid();
        if (fields.contains("question")) {
            number(input.get("question"),3);
            number(input.get("option"),2);
        }
        return action;
    }

    private static long number(Object value, long max) {
        if (value instanceof Integer || value instanceof Long) {
            long parsed = ((Number)value).longValue();
            if (parsed >= 0 && parsed <= max) return parsed;
        }
        throw invalid();
    }

    private static String newId() { return "skill_" + UUID.randomUUID().toString().replace("-",""); }
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY,"invalid local skill command");
    }
    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"local skill state has changed");
    }
    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"local skill pin unavailable");
    }
}
