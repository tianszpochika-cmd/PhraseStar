package com.englishflow.content.web;

import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ContentPayloadHash;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/** A version refers to protected questions and evidence by digest. No answer is copied into an outline. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
@ConditionalOnProperty(name={"content.curriculum.local.enabled","content.outline.local.enabled"},havingValue="true")
final class LocalOutlineSources {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final GradableAssessmentSnapshotController snapshots;
    private static final List<String> LEVELS = List.of("A1","A2","B1");
    private static final List<String> WORD_FIELDS = List.of("forms","derivations","collocations","synonyms","examples");
    private static final Pattern REJECT = Pattern.compile(
            "[<>@\\p{Cc}\\p{Cf}\\p{Cs}]|://|(?i:javascript:|data:|www\\.|bearer\\s|password|private.key|access.token|cookie:)|[0-9]{7}");
    private static final String LOAD = """
            SELECT c.content_id,c.content_code,c.content_epoch,c.projection_version,c.title,c.target_level,
                   c.current_published_version_id,
                   v.content_version_id,v.status,v.payload_json,v.published_at,v.archived_at,
                   v.copyright_status,v.rights_allows_learning,v.rights_source_code,v.rights_license_code,
                   v.rights_permitted_channels,v.rights_starts_at,v.rights_expires_at,v.authorization_evidence_ref,
                   v.editor,v.first_reviewer,v.final_reviewer,v.publisher
              FROM content_definition c JOIN content_version v ON v.content_id=c.content_id
               AND v.content_version_id=c.current_published_version_id
             WHERE c.tenant_id='platform' AND c.content_code LIKE 'lab.practice.%'
               AND c.content_code NOT LIKE 'lab.practice.workbook.%'
               AND c.kind='COURSE_UNIT' AND c.locale='en-US'
             ORDER BY c.content_code
            """;

    LocalOutlineSources(JdbcTemplate jdbc,ObjectMapper mapper,GradableAssessmentSnapshotController snapshots) {
        this.jdbc=jdbc;
        this.mapper=mapper;
        this.snapshots=snapshots;
    }

    record Source(String code,String level,int order,String version,String title,String goal,String digest,
                  List<Map<String,Object>> skills,List<String> paragraphs) {
        Map<String,Object> seed(String prerequisite) {
            var words = skills.stream().limit(5).map(skill -> {
                Map<String,Object> word = new LinkedHashMap<>();
                word.put("headword",skill.get("label"));
                WORD_FIELDS.forEach(name -> word.put(name,List.of()));
                return word;
            }).toList();
            return Map.of("contentCode",code,"sourceVersion",version,"sourceDigest",digest,"title",title,"goal",goal,
                    "prerequisites",prerequisite==null ? List.of() : List.of(prerequisite),"words",words,"skills",skills);
        }
    }

    Map<String,Source> current() {
        var result = new HashMap<String,Source>();
        var used = new HashSet<Long>();
        var days = new HashSet<Integer>();
        // A single statement selects the authoritative pointers and rights for all 90 synthetic lessons.
        for (var row : jdbc.queryForList(LOAD)) {
            long version = ((Number)row.get("content_version_id")).longValue();
            String code = (String)row.get("content_code");
            var course = snapshots.reviewCourse(row,version,code);
            Object raw = row.get("payload_json");
            String json = raw instanceof byte[] data ? new String(data,StandardCharsets.UTF_8) : (String)raw;
            Map<?,?> payload = mapper.readValue(json,Map.class);
            String level = row.get("target_level").toString();
            if (!LEVELS.contains(level) || !level.equals(payload.get("targetLevel")) || course.questions().size()!=21) {
                throw unavailable();
            }
            List<String> paragraphs = new ArrayList<>();
            for (Object obj : items(((Map<?,?>)payload.get("readingArticle")).get("blocks"),1,100)) {
                var block = (Map<?,?>)obj;
                String value = course.evidence().get(block.get("blockId"));
                if (value==null || value.length()>5000) throw unavailable();
                paragraphs.add(value);
            }
            int day=0;
            List<Map<String,Object>> skills = new ArrayList<>();
            for (Object obj : items(payload.get("items"),7,7)) {
                var skill = (Map<?,?>)obj;
                var def = (Map<?,?>)skill.get("definition");
                int index = skills.size()+1;
                String expected = index<=5 ? "VOCABULARY" : index==6 ? "BASIC_GRAMMAR" : "READING";
                int order = ((Number)def.get("lessonOrder")).intValue();
                if (day==0) day=order;
                if (order<1 || order>90 || order!=day || !expected.equals(def.get("skill"))
                        || !Integer.toString(index).equals(skill.get("displayOrder").toString())
                        || !(code + ".skill." + index).equals(skill.get("itemCode"))) throw unavailable();
                List<String> ids = new ArrayList<>();
                List<String> evidence = new ArrayList<>();
                for (var candidate : items(def.get("questionIds"),3,3)) {
                    long id = ((Number)candidate).longValue();
                    var question = course.questions().get(id);
                    if (question==null || !used.add(id)) throw unavailable();
                    ids.add(Long.toString(id));
                    String block=question.evidenceBlockId();
                    if (block!=null) {
                        if (!course.evidence().containsKey(block)) throw unavailable();
                        evidence.add(block);
                    } else if (index==7) throw unavailable();
                }
                skills.add(Map.of("itemCode",skill.get("itemCode"),"dimension",expected,"label",skill.get("displayText"),
                        "questionIds",List.copyOf(ids),"evidenceBlocks",List.copyOf(evidence)));
            }
            String digest=ContentPayloadHash.sha256(Map.of("snapshot",course.snapshotHash(),"article",payload.get("readingArticle"),
                    "items",payload.get("items"),"version",version,"code",code));
            if (!days.add(day) || result.put(code,new Source(code,level,day,Long.toString(version),
                    row.get("title").toString(),payload.get("summary").toString(),digest,
                    List.copyOf(skills),List.copyOf(paragraphs)))!=null) throw unavailable();
        }
        if (result.size()!=90 || used.size()!=1890) throw unavailable();
        return result;
    }

    static Map<String,Object> seed(Map<String,Source> sources) {
        var chapters = new ArrayList<Map<String,Object>>();
        for (String level : LEVELS) {
            var units = sources.values().stream().filter(s -> s.level.equals(level))
                    .sorted(Comparator.comparingInt(Source::order)).toList();
            if (units.size()!=30) throw unavailable();
            var lessons = new ArrayList<Map<String,Object>>();
            String prior = null;
            for (var unit : units) {
                lessons.add(unit.seed(prior));
                prior=unit.code;
            }
            chapters.add(Map.of("level",level,"label",level,"lessons",lessons));
        }
        return Map.of("title","Everyday English · A1–B1","chapters",chapters);
    }

    static Map<String,Object> validate(Object value,Map<String,Source> sources) {
        var book=object(value,"title","chapters");
        text(book.get("title"),160);
        var seen = new HashSet<String>();
        int grade=0;
        for (Object raw : items(book.get("chapters"),3,3)) {
            var chapter=object(raw,"level","label","lessons");
            if (!LEVELS.get(grade++).equals(chapter.get("level"))) throw invalid();
            text(chapter.get("label"),140);
            for (Object entry : items(chapter.get("lessons"),30,30)) {
                var unit=object(entry,"contentCode","sourceVersion","sourceDigest","title","goal","prerequisites","words","skills");
                var source=sources.get(unit.get("contentCode"));
                if (source==null || !source.level.equals(chapter.get("level")) || !source.digest.equals(unit.get("sourceDigest"))
                        || !source.version.equals(unit.get("sourceVersion")) || !source.skills.equals(unit.get("skills"))) {
                    throw conflict();
                }
                text(unit.get("title"),160);
                text(unit.get("goal"),360);
                var local = new HashSet<>();
                for (Object requirement : items(unit.get("prerequisites"),0,12)) {
                    // Earlier-only references exclude cycles, self-references and missing units.
                    if (!seen.contains(requirement) || !local.add(requirement)) throw invalid();
                }
                if (!seen.add(source.code)) throw invalid();
                int index=0;
                for (Object rawWord : items(unit.get("words"),5,5)) {
                    var word=object(rawWord,"headword","forms","derivations","collocations","synonyms","examples");
                    if (!source.skills.get(index++).get("label").equals(word.get("headword"))) throw conflict();
                    for (String name : WORD_FIELDS) {
                        var unique = new HashSet<>();
                        boolean example = name.equals("examples");
                        for (Object item : items(word.get(name),0,example?3:6)) {
                            String valueText=text(item,example?350:name.equals("collocations")?160:90);
                            if (!unique.add(valueText.toLowerCase(java.util.Locale.ROOT))) throw invalid();
                        }
                    }
                }
            }
        }
        if (seen.size()!=90 || sources.size()!=90) throw invalid();
        return book;
    }

    static Map<String,Object> shelf(Map<String,Object> book,Map<String,Source> sources,int version,String selected) {
        var result=new LinkedHashMap<String,Object>();
        result.put("title",book.get("title"));
        result.put("version",version);
        var chapters=new ArrayList<Map<String,Object>>();
        for (Object row : (List<?>)book.get("chapters")) {
            var chapter=(Map<?,?>)row;
            var lessons=new ArrayList<Map<String,Object>>();
            for (Object entry : (List<?>)chapter.get("lessons")) {
                var unit=(Map<?,?>)entry;
                var card=new LinkedHashMap<String,Object>();
                for (String field : List.of("title","goal","contentCode","sourceVersion","prerequisites")) {
                    card.put(field,unit.get(field));
                }
                lessons.add(card);
                if (selected!=null && selected.equals(unit.get("contentCode"))) {
                    var lesson=new LinkedHashMap<>(card);
                    var source=sources.get(selected);
                    lesson.put("paragraphs",source.paragraphs);
                    lesson.put("grammar",source.skills.get(5).get("label"));
                    lesson.put("words",unit.get("words"));
                    result.put("lesson",lesson);
                }
            }
            chapters.add(Map.of("level",chapter.get("level"),"label",chapter.get("label"),"lessons",lessons));
        }
        if (selected!=null && !result.containsKey("lesson")) throw unavailable();
        result.put("chapters",chapters);
        return result;
    }

    @SuppressWarnings("unchecked")
    private static Map<String,Object> object(Object raw,String... names) {
        if (!(raw instanceof Map<?,?> value) || !value.keySet().equals(Set.of(names))) throw invalid();
        return (Map<String,Object>)value;
    }

    private static String text(Object raw,int max) {
        if (!(raw instanceof String value) || value.isBlank() || !value.equals(value.strip()) || value.length()>max
                || REJECT.matcher(value).find()) throw invalid();
        return value;
    }

    private static List<?> items(Object raw,int min,int max) {
        if (!(raw instanceof List<?> list) || list.size()<min || list.size()>max) throw invalid();
        return list;
    }

    static ContentOperationException unavailable() {
        return ContentOperationException.notFound("LOCAL_OUTLINE_UNAVAILABLE","local curriculum is unavailable");
    }
    static ContentOperationException conflict() {
        return ContentOperationException.conflict("LOCAL_OUTLINE_CONFLICT","course version or source changed");
    }
    static ContentOperationException invalid() {
        return ContentOperationException.badRequest("LOCAL_OUTLINE_INVALID","invalid local course structure");
    }
}
