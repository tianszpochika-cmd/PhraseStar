package com.englishflow.content.web;

import com.englishflow.content.domain.ContentPayloadHash;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.time.Instant;
import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** L55. Read only eligible local publications, never the course answer rules.
 * A missing course does not grant access to its earlier published text. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name={"content.curriculum.local.enabled","assessment.local.skills.enabled"},havingValue="true")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
final class LocalPracticeContent {
    static final String EDITION="local-course-skills-v1";
    private static final String COURSE="lab[.]practice[.][a-z0-9.-]{1,105}";
    private static final String SELECT="""
            SELECT c.content_code,c.content_id,c.title,c.current_published_version_id,v.content_version_id,
                   v.status,v.published_at,v.archived_at,v.editor,v.first_reviewer,v.final_reviewer,v.publisher,
                   v.copyright_status,v.rights_allows_learning,v.rights_source_code,v.rights_license_code,
                   v.rights_permitted_channels,v.rights_starts_at,v.rights_expires_at,v.authorization_evidence_ref,
                   JSON_UNQUOTE(v.payload_json->'$.targetLevel') AS lesson_level,
                   CASE WHEN c.content_code=? THEN JSON_UNQUOTE(v.payload_json->'$.readingArticle.blocks') END AS blocks
              FROM content_definition c JOIN content_version v ON v.content_id=c.content_id
                AND c.current_published_version_id=v.content_version_id
             WHERE c.tenant_id='platform' AND c.kind='COURSE_UNIT' AND c.locale='en-US'
               AND c.content_code LIKE 'lab.practice.%' AND v.status='PUBLISHED'
               AND v.rights_source_code='LOCAL-SYNTHETIC-COURSE-V1' AND v.rights_license_code='LOCAL-TEST-ONLY'
               AND v.copyright_status='ACTIVE' AND v.rights_allows_learning=1
               AND JSON_UNQUOTE(v.payload_json->'$.readingRuleSeal') REGEXP '^[0-9a-fA-F]{64}$'
            """;

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final GradableAssessmentSnapshotController snapshots;
    private final List<Map<String,Object>> prompts;
    private final Map<String,String> examples;

    LocalPracticeContent(JdbcTemplate jdbc,ObjectMapper mapper,GradableAssessmentSnapshotController snapshots)
            throws java.io.IOException {
        this.jdbc=jdbc;
        this.mapper=mapper;
        this.snapshots=snapshots;
        var edition=resource("writing-workshop-v1");
        if(!EDITION.equals(edition.path("edition").asString()) || edition.path("writing").size()!=18) throw unavailable();
        var writing=new ArrayList<Map<String,Object>>();
        for(var raw:edition.path("writing")) {
            var prompt=new LinkedHashMap<String,Object>();
            int id=writing.size()+1;
            if(raw.path("promptId").asInt()!=id || !List.of("TRANSLATE","IMITATE","CORRECT").get((id-1)%3)
                    .equals(raw.path("mode").asString())) throw unavailable();
            prompt.put("promptId",id);
            for(String key:List.of("level","mode","prompt","promptEn","tip","tipEn")) {
                prompt.put(key,plain(raw.path(key),key.startsWith("tip")?480:1100));
            }
            var references=new ArrayList<String>();
            for(var value:raw.path("references")) references.add(plain(value,480));
            if(references.size()<2 || references.size()>5 || Set.copyOf(references).size()!=references.size()) throw unavailable();
            prompt.put("references",List.copyOf(references));
            prompt.put("promptPin",ContentPayloadHash.sha256(prompt));
            writing.add(Map.copyOf(prompt));
        }
        prompts=List.copyOf(writing);
        var sounds=resource("phonetics-v1");
        if(!"LOCAL_EN_48_V1".equals(sounds.path("setCode").asString()) || sounds.path("items").size()!=48) throw unavailable();
        var refs=new HashMap<String,String>();
        for(var sound:sounds.path("items"))
            refs.put("SOUND:"+sound.path("phonemeId").asInt(),plain(sound.path("exampleWord"),40));
        for(var p:sounds.path("pairs"))for(String side:List.of("left","right"))
            refs.put("PAIR:"+p.path("pairId").asInt()+":"+side,plain(p.path(side+"Word"),40));
        int number=0;
        for(var line:resource("local-skills-v1").path("dictation"))
            refs.put("REFERENCE:"+number++,plain(line,512));
        examples=Map.copyOf(refs);
    }

    private tools.jackson.databind.JsonNode resource(String file) throws java.io.IOException {
        try(var input=new ClassPathResource("local-skills/"+file+".json").getInputStream()) {
            var source=mapper.readTree(input);
            if(!"LOCAL_SYNTHETIC_ONLY".equals(source.path("scope").asString()))throw unavailable();
            return source;
        }
    }

    private static String plain(tools.jackson.databind.JsonNode node,int max) {
        if(!node.isString()) throw unavailable();
        String value=node.asString();
        if(value.isBlank() || value.length()>max) throw unavailable();
        return value;
    }

    static String digest(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch(java.security.NoSuchAlgorithmException impossible){ throw new IllegalStateException(impossible); }
    }
    static Map<String,String> clip(String kind,String ref,String text) {
        String normalized=Normalizer.normalize(text,Normalizer.Form.NFC).strip().replaceAll("(?U)\\s+"," ");
        String content=digest(normalized);
        return Map.of("contentDigest",content,"clipId",digest("LOCAL_SKILL_AUDIO_V1|"+kind+"|"+ref+"|"+content));
    }

    private List<Map<String,Object>> eligible(String selected,boolean single) {
        if(selected!=null && !selected.matches(COURSE)) throw missing();
        var rows=single ? jdbc.queryForList(SELECT+" AND c.content_code=?",selected,selected)
                : jdbc.queryForList(SELECT+" ORDER BY lesson_level,c.content_code LIMIT 401",selected);
        var now=Instant.now();
        return rows.stream().filter(row->{
            try {
                snapshots.requireGradable(row,((Number)row.get("content_version_id")).longValue(),now);
                return true;
            } catch (ResponseStatusException denied) {
                if(denied.getStatusCode()==HttpStatus.GONE || denied.getStatusCode()==HttpStatus.FORBIDDEN) return false;
                throw denied;
            }
        }).toList();
    }

    Map<String,Object> source(String code) {
        var list=new ArrayList<Map<String,Object>>();
        var answer=new LinkedHashMap<String,Object>();
        answer.put("edition",EDITION);
        answer.put("writing",prompts);
        for(var row:eligible(code,false)) {
            String key=String.valueOf(row.get("content_code"));
            String level=String.valueOf(row.get("lesson_level"));
            if(!key.matches(COURSE) || !level.matches("[ABC][12]") || list.size()>=400) throw unavailable();
            var lesson=Map.<String,Object>of("courseCode",key,"courseVersion",row.get("content_version_id"),
                    "title",String.valueOf(row.get("title")),"level",level);
            list.add(lesson);
            if(key.equals(code)) {
                var detail=new LinkedHashMap<>(lesson);
                var blocks=blocks(row);
                var segments=new ArrayList<Map<String,String>>();
                for(int i=0;i<3;i++) {
                    var block=blocks.get(i);
                    String text=plain(block.path("text"),1500);
                    var item=new LinkedHashMap<>(clip("COURSE",key+":"+i,text));
                    item.put("text",text);
                    item.put("translation",plain(block.path("translation"),1500));
                    segments.add(Map.copyOf(item));
                }
                detail.put("segments",segments);
                answer.put("course",detail);
            }
        }
        if(code!=null && !answer.containsKey("course")) throw missing();
        answer.put("courses",list);
        return answer;
    }

    private tools.jackson.databind.JsonNode blocks(Map<String,Object> row) {
        Object data=row.get("blocks");
        var parsed=mapper.readTree(data instanceof byte[] bytes?new String(bytes,StandardCharsets.UTF_8):String.valueOf(data));
        if(!parsed.isArray() || parsed.size()!=3) throw unavailable();
        return parsed;
    }

    String sourceText(String kind,String ref) {
        if("COURSE".equals(kind)) {
            if(!ref.matches(COURSE+":[012]")) throw missing();
            String code=ref.substring(0,ref.length()-2);
            var rows=eligible(code,true);
            if(rows.size()!=1 || !code.equals(rows.getFirst().get("content_code"))) throw missing();
            return plain(blocks(rows.getFirst()).get(ref.charAt(ref.length()-1)-'0').path("text"),1500);
        }
        String text=examples.get(kind+":"+ref);
        if(text==null) throw missing();
        return text;
    }
    private static ResponseStatusException unavailable() { return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE); }
    static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND); }
}
