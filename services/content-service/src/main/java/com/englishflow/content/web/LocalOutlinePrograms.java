package com.englishflow.content.web;

import com.englishflow.content.domain.ContentPayloadHash;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.ObjectMapper;
import static com.englishflow.content.web.LocalOutlineSources.*;

/** Optional, immutable extensions on the existing outline version and approval ledger. */
final class LocalOutlinePrograms {
    static final Pattern WORKBOOK=Pattern.compile("lab[.]practice[.]workbook[.]([abc][12])[.]([1-9][0-9]?)");
    private static final Pattern ID=Pattern.compile("[a-z][a-z0-9._-]{1,63}");
    private static final Set<String> LEVELS=Set.of("A1","A2","B1","B2","C1","C2");
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    LocalOutlinePrograms(JdbcTemplate jdbc,ObjectMapper mapper) {
        this.jdbc=jdbc;
        this.mapper=mapper;
    }

    record Material(String contentCode,String sourceVersion,String sourceDigest,String title,String goal,
                    String level,String kind,int mediaCount) {}

    record Snapshot(Map<String,Object> payload, String hash) {}

    static Snapshot snapshot(Map<String,Object> program,String bookDigest) {
        // A new edition cloned from a legacy book retains precisely its layout.
        // This marker has its own hash. It is neither generated study content
        // nor an invented link to a previously unassigned exercise.
        var payload=program==null?Map.<String,Object>of("layout","ORIGINAL","bookDigest",bookDigest):program;
        return new Snapshot(payload,ContentPayloadHash.sha256(payload));
    }

    void append(int version,Snapshot snapshot) {
        jdbc.update("INSERT INTO content_local_outline_program(version_no,program_json,program_hash) VALUES (?,?,?)",
                version,mapper.writeValueAsString(snapshot.payload),snapshot.hash);
    }

    @SuppressWarnings("unchecked")
    Map<String,Object> read(int version,String expected,String bookDigest) {
        var rows=jdbc.query("SELECT program_hash,program_json FROM content_local_outline_program WHERE version_no=?",
                (rs,index)->new Snapshot(mapper.readValue(rs.getString(2),Map.class),rs.getString(1)),version);
        if (expected==null && rows.isEmpty())return null; // only V39 rows
        if (expected==null || rows.size()!=1) throw conflict();
        var stored=rows.getFirst();
        if(!expected.equals(stored.hash) || !expected.equals(ContentPayloadHash.sha256(stored.payload)))throw conflict();
        if(stored.payload.equals(Map.of("layout","ORIGINAL","bookDigest",bookDigest)))return null;
        return stored.payload;
    }

    /** Validate both current grants and exact identities. Forward links and
     * cycles fail by construction. Authoring digests never reach a learner. */
    static Map<String,Object> validateProgram(Object candidate, Map<String,Material> materials, boolean learner,
                                              String selectedCode) {
        var seen=new HashSet<String>();
        var identities=new HashSet<String>();
        var courses=new ArrayList<Map<String,Object>>();
        for(Object raw:items(object(candidate,"courses").get("courses"),1,12)) {
            var course=object(raw,"courseId","title","goal","chapters");
            String courseId=identifier(course.get("courseId"),identities);
            var chapters=new ArrayList<Map<String,Object>>();
            for(Object rawChapter:items(course.get("chapters"),1,24)) {
                var chapter=object(rawChapter,"chapterId","level","label","lessons");
                String chapterId=identifier(chapter.get("chapterId"),identities);
                String level=text(chapter.get("level"),2);
                if(!LEVELS.contains(level))throw invalid();
                var lessons=new ArrayList<Map<String,Object>>();
                for(Object rawLesson:items(chapter.get("lessons"),1,100)) {
                    var lesson=object(rawLesson,"contentCode","sourceVersion","sourceDigest","title","goal",
                            "minutes","prerequisites");
                    if(!(lesson.get("contentCode") instanceof String code))throw invalid();
                    var source=materials.get(code);
                    if(source==null)throw unavailable();
                    if(!source.sourceVersion.equals(lesson.get("sourceVersion")) ||
                            !source.sourceDigest.equals(lesson.get("sourceDigest")))throw conflict();
                    if(!source.level.equals(level) || seen.contains(code))throw invalid();
                    if(!(lesson.get("minutes") instanceof Integer minutes) || minutes<1 || minutes>180)throw invalid();
                    text(lesson.get("title"),160);
                    text(lesson.get("goal"),512);
                    var prerequisites=new HashSet<String>();
                    for(Object ref:items(lesson.get("prerequisites"),0,12)) {
                        if(!(ref instanceof String key) || !seen.contains(key) || !prerequisites.add(key))throw invalid();
                    }
                    if(!seen.add(code) || seen.size()>271)throw invalid();
                    var exposed=new LinkedHashMap<>(lesson);
                    if(learner)exposed.remove("sourceDigest");
                    lessons.add(exposed);
                }
                chapters.add(Map.of("chapterId",chapterId,"label",text(chapter.get("label"),160),
                        "level",level,"lessons",lessons));
            }
            courses.add(Map.of("courseId",courseId,"title",text(course.get("title"),160),
                    "goal",text(course.get("goal"),512),"chapters",chapters));
        }
        if(selectedCode!=null && !seen.contains(selectedCode))throw unavailable();
        return Map.of("courses",courses);
    }

    private static String identifier(Object raw,Set<String> unique) {
        if(!(raw instanceof String id) || !ID.matcher(id).matches() || !unique.add(id))throw invalid();
        return id;
    }
}
