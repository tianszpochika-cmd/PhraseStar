package com.englishflow.content.web;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.ObjectMapper;
import static org.springframework.http.HttpStatus.CONFLICT;
import org.springframework.web.server.ResponseStatusException;

/** Content-owned synthetic copies. Never grants rights to an editorial draft.
 * Input hashes cover all 113 inspected packs' lexeme fields and the additional
 * vocabulary notes of the reviewed local edition. Unknown revisions fail closed. */
final class LocalLexiconMaterial {
    static final String INPUT="db9036d7cd69316c5e94850c356ceacd1bfbe0560cb14ce123ef75390f6f4d7c";
    static final String BOOK="bd7f7275663b3cf9a5b0581b73a55364e04b06e8bfd05fa094dc6149df95816b";
    static final String SOURCE=hash("LOCAL-TEST-ONLY|lexicon-v1|"+INPUT+"|"+BOOK);
    static final int SIZE=5000;
    private static final String CANDIDATES="""
            SELECT LOWER(headword) AS normalized, SHA2(CAST(fields_json AS CHAR CHARACTER SET utf8mb4),256) AS fingerprint,
                   fields_json
              FROM lexeme WHERE tenant_id='platform' AND pack_code LIKE 'VOCAB-EN-LAB-%'
               AND availability='DRAFT' AND fields_json->>'$.licenseCode'='PENDING-REVIEW'
               AND fields_json->>'$.sourceCode' IN ('LOCAL-EN-COURSE-V1','LOCAL-EN-DICTIONARY-V1','LOCAL-EN-USAGE-V1')
               AND BINARY headword=BINARY fields_json->>'$.headword' AND BINARY cefr=BINARY fields_json->>'$.cefr'
             ORDER BY BINARY LOWER(headword) FOR SHARE
            """;
    private static final Map<String,String> DISTINCTIONS=new HashMap<>();
    static {
        contrast("borrow","lend","borrow 是借入，常接 from。lend 是借出，常接 to。");
        contrast("affect","effect","affect 通常作动词表示影响。effect 通常作名词表示结果或作用。");
        contrast("accept","except","accept 指接受。except 作介词时指除了某人或某物。");
        contrast("advice","advise","advice 是不可数名词，指建议。advise 是动词，指提出建议。");
        contrast("adapt","adopt","adapt 表示适应或改编。adopt 表示采纳，也可指收养。");
        contrast("raise","rise","raise 常接被提升的事物。rise 表示自身上升，后面不直接接宾语。");
        contrast("effective","efficient","effective 关注是否达到目标，efficient 关注是否节省时间和资源。");
        contrast("expand","extend","expand 常指规模或体积增大，extend 常指范围、长度或时间延长。");
        contrast("loose","lose","loose 作形容词表示宽松的。lose 是动词，表示丢失或输掉。");
        contrast("desert","dessert","desert 作名词表示沙漠，重音在前。dessert 表示餐后甜点，重音在后。");
        contrast("quiet","quite","quiet 是安静的，常作形容词。quite 是副词，可表示相当或完全。");
        contrast("form","from","form 可指形式或表格。from 是表示来源或起点的介词。");
        contrast("office","officer","office 可指办公室或职务。officer 通常指有职权的人，如警官。");
    }
    private static void contrast(String a,String b,String text) {
        DISTINCTIONS.put(a,text); DISTINCTIONS.put(b,text);
    }
    static String hash(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch(java.security.NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
    }

    private static ResponseStatusException stale() {
        return new ResponseStatusException(CONFLICT,"local lexicon requires a verified input edition");
    }

    static void publish(JdbcTemplate jdbc,ObjectMapper mapper) {
        var books=jdbc.queryForList("""
                SELECT v.book_json FROM content_local_outline_version v JOIN content_local_outline o
                ON v.version_no=o.active_version WHERE SHA2(v.book_json,256)=? FOR SHARE
                """,String.class,BOOK);
        if(books.size()!=1)throw stale();
        var notes=new HashMap<String,tools.jackson.databind.JsonNode>();
        for(var chapter:mapper.readTree(books.getFirst()).path("chapters")) {
            for(var lesson:chapter.path("lessons")) for(var word:lesson.path("words")) {
                if(notes.put(word.path("headword").asString().toLowerCase(Locale.ROOT),word)!=null)throw stale();
            }
        }
        if(notes.size()!=450)throw stale();
        record Source(String word,String fingerprint,String json) {}
        var rows=jdbc.query(CANDIDATES,(r,i)->new Source(r.getString(1),r.getString(2),r.getString(3)));
        StringJoiner proof=new StringJoiner("\n");
        var unique=new HashSet<String>();
        for(var row:rows) {
            if(!row.word().matches("[a-z][a-z -]{0,127}") || !unique.add(row.word()))throw stale();
            proof.add(row.word()+"\t"+row.fingerprint());
        }
        if(rows.size()!=SIZE || !hash(proof.toString()).equals(INPUT) || !unique.containsAll(notes.keySet())
                || !unique.containsAll(DISTINCTIONS.keySet()))throw stale();

        // One transaction, batches bounded below MySQL's statement size.
        for(int i=0;i<rows.size();i+=100) {
            var batch=rows.subList(i,Math.min(i+100,rows.size()));
            var args=new ArrayList<Object>();
            for(var row:batch) {
                var draft=mapper.readTree(row.json());
                var sense=draft.path("senses").get(0);
                String key="lv_"+hash("trial-en|"+row.word()).substring(0,32);
                var object=mapper.createObjectNode();
                object.put("vocabularyId",key);
                object.put("word",row.word());
                object.put("level",draft.path("cefr").asString());
                object.put("partOfSpeech",sense.path("pos").asString());
                object.put("meaningCn",sense.path("meaningCn").asString());
                if(sense.has("meaningEn"))object.put("definitionEn",sense.get("meaningEn").asString());
                var examples=object.putArray("examples");
                for(var e:sense.path("examples"))examples.addObject().put("en",e.path("en").asString()).put("cn",e.path("cn").asString());
                var pairs=object.putArray("collocations");
                for(var c:draft.path("collocations"))pairs.addObject().put("text",c.path("text").asString()).put("meaningCn",c.path("meaningCn").asString());
                var note=notes.get(row.word());
                for(String field:List.of("forms","derivations","synonyms")) {
                    var list=object.putArray(field);
                    if(note!=null)for(var item:note.path(field))list.add(item.asString());
                }
                var contrast=object.putArray("confusables");
                if(DISTINCTIONS.containsKey(row.word()))contrast.add(DISTINCTIONS.get(row.word()));
                args.addAll(List.of(SOURCE,key,row.word(),draft.path("cefr").asString(),mapper.writeValueAsString(object)));
            }
            int count=jdbc.update("INSERT INTO content_local_lexicon_entry(source_digest,vocabulary_id,word_normalized,cefr,details_json) VALUES "
                    +String.join(",", Collections.nCopies(batch.size(),"(?,?,?,?,?)")),args.toArray());
            if(count!=batch.size())throw stale();
        }
    }
}
