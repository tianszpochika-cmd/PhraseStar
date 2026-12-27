package com.englishflow.content.web;

import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Exact lookup for the local B3 reader and B25 cards. Never falls back to a draft. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
@ConditionalOnProperty(name="content.lexicon.local.enabled",havingValue="true")
public final class PublishedLexicon {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private static final String LOOKUP="""
            SELECT e.details_json, h.revision, e.vocabulary_id, e.word_normalized, e.cefr
              FROM content_local_lexicon_entry e JOIN content_local_lexicon_release h
                ON e.source_digest=h.source_digest
             WHERE h.enabled=1 AND h.revision=(SELECT MAX(revision) FROM content_local_lexicon_release)
            """;

    public PublishedLexicon(JdbcTemplate jdbc,ObjectMapper mapper) {
        this.jdbc=jdbc;
        this.mapper=mapper;
    }

    public Optional<Map<String,Object>> lookup(String english) {
        if(english==null || !english.matches("[A-Za-z][A-Za-z -]{0,127}")) return Optional.empty();
        return find(" AND e.word_normalized=?",english.toLowerCase(Locale.ROOT));
    }

    public Optional<Map<String,Object>> byId(String vocabularyId) {
        if(vocabularyId==null || !vocabularyId.matches("lv_[0-9a-f]{32}")) return Optional.empty();
        return find(" AND e.vocabulary_id=?",vocabularyId);
    }

    private Optional<Map<String,Object>> find(String suffix,String value) {
        var rows=jdbc.query(LOOKUP+" AND h.source_digest=?"+suffix,(r,n)->{
            var entry=entry(r.getString(1),r.getString(3),r.getString(4),r.getString(5));
            var example=(Map<?,?>)((List<?>)entry.get("examples")).getFirst();
            var fields=new LinkedHashMap<>(entry);
            fields.put("example",example.get("en"));
            fields.put("exampleTranslation",example.get("cn"));
            fields.put("contentVersionId",r.getLong(2));
            return Map.copyOf(fields);
        },LocalLexiconMaterial.SOURCE,value);
        if(!rows.isEmpty())requireComplete();
        return rows.stream().findFirst();
    }

    private record Head(int revision,boolean enabled) {}

    private Head head(boolean lock) {
        var list=jdbc.query("SELECT revision,enabled,source_digest FROM content_local_lexicon_release"
                +" ORDER BY revision DESC LIMIT 1"+(lock?" FOR UPDATE":""),(r,i)->{
            if(!LocalLexiconMaterial.SOURCE.equals(r.getString(3)))throw conflict();
            return new Head(r.getInt(1),r.getBoolean(2));
        });
        return list.isEmpty()?new Head(0,false):list.getFirst();
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"local lexicon revision changed");
    }

    Map<String,Object> current() {
        var h=head(false);
        if(h.enabled())requireComplete();
        return Map.of("revision",h.revision(),"available",h.enabled(),"sourceDigest",LocalLexiconMaterial.SOURCE,
                "size",h.enabled()?LocalLexiconMaterial.SIZE:0);
    }

    private void requireComplete() {
        if(jdbc.queryForObject("SELECT COUNT(*) FROM content_local_lexicon_entry WHERE source_digest=?",
                Integer.class,LocalLexiconMaterial.SOURCE)!=LocalLexiconMaterial.SIZE)throw unavailable();
    }

    Map<String,Object> change(int revision,boolean enable,String author) {
        if(!org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("release and receipt require one owner transaction");
        }
        Head h=head(true);
        if(revision!=h.revision() || h.enabled()==enable)throw conflict();
        try {
            jdbc.update("INSERT INTO content_local_lexicon_release(revision,enabled,source_digest,actor_hash) VALUES (?,?,?,?)",
                    Math.incrementExact(revision),enable,LocalLexiconMaterial.SOURCE,author);
        } catch (org.springframework.dao.DuplicateKeyException duplicate) { throw conflict(); }
        if(revision==0)LocalLexiconMaterial.publish(jdbc,mapper);
        return current();
    }

    static String token(int revision,String q,String level,String key) {
        return "lex1."+key+"."+LocalLexiconMaterial.hash(String.join("|",LocalLexiconMaterial.SOURCE,
                Integer.toString(revision),Objects.toString(q,""),Objects.toString(level,""),key));
    }

    Map<String,Object> search(String q,String level,String token,int pageSize,String id,Long revision) {
        if(pageSize<1 || pageSize>100 || q!=null && !q.matches("[a-zA-Z -]{0,128}")
                || level!=null && !level.matches("[ABC][12]") || id!=null && !id.matches("lv_[a-f0-9]{32}")
                || token!=null && (id!=null || !token.matches("lex1[.]lv_[a-f0-9]{32}[.][a-f0-9]{64}"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        var h=head(false);
        if(!h.enabled())throw new ResponseStatusException(HttpStatus.GONE,"trial vocabulary not available");
        requireComplete();
        if(revision!=null && h.revision()!=revision.longValue())throw conflict();
        String where=" FROM content_local_lexicon_entry WHERE source_digest=?";
        var args=new ArrayList<Object>();
        args.add(LocalLexiconMaterial.SOURCE);
        if(q!=null && !q.isBlank()) {
            where+=" AND word_normalized LIKE ?";
            args.add(q.trim().toLowerCase(Locale.ROOT)+"%");
        }
        if(level!=null){where+=" AND cefr=?";args.add(level);}
        if(id!=null){where+=" AND vocabulary_id=?";args.add(id);}
        int count=jdbc.queryForObject("SELECT COUNT(*)"+where,Integer.class,args.toArray());
        if(token!=null) {
            String after=token.split("[.]")[1];
            if(!token(h.revision(),q,level,after).equals(token))throw conflict();
            var pin=new ArrayList<>(args);
            pin.add(after);
            var cursor=jdbc.queryForList("SELECT word_normalized"+where+" AND vocabulary_id=?",String.class,pin.toArray());
            if(cursor.size()!=1)throw conflict();
            where+=" AND word_normalized>?";
            args.add(cursor.getFirst());
        }
        args.add(pageSize+1);
        var page=jdbc.query("SELECT details_json,vocabulary_id,word_normalized,cefr"+where+" ORDER BY word_normalized LIMIT ?",
                (r,n)->entry(r.getString(1),r.getString(2),r.getString(3),r.getString(4)),args.toArray());
        if(!h.equals(head(false)))throw conflict();
        var result=new LinkedHashMap<String,Object>();
        result.put("total",count);
        result.put("revision",h.revision());
        if(page.size()>pageSize)result.put("nextCursor",token(h.revision(),q,level,(String)page.get(pageSize-1).get("vocabularyId")));
        result.put("items",page.stream().limit(pageSize).toList());
        return result;
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"invalid local release");
    }

    private static boolean label(Object value) {
        return value instanceof String text && !text.isBlank() && text.length()<=450
                && text.chars().noneMatch(Character::isISOControl);
    }

    private static boolean validPair(Object value,Set<String> names) {
        return value instanceof Map<?,?> fields && fields.keySet().equals(names)
                && fields.values().stream().allMatch(PublishedLexicon::label);
    }

    @SuppressWarnings("unchecked")
    Map<String,Object> entry(String json,String id,String word,String level) {
        Map<String,Object> result;
        try { result=mapper.readValue(json,Map.class); }
        catch(tools.jackson.core.JacksonException | IllegalArgumentException failure){throw unavailable();}
        var required=Set.of("vocabularyId","word","meaningCn","partOfSpeech","level",
                "examples","collocations","forms","derivations","synonyms","confusables");
        if(result==null || !result.keySet().containsAll(required)
                || result.size()!=required.size()+(result.containsKey("definitionEn")?1:0)
                || word==null || !word.matches("[a-z][a-z -]{0,127}") || !word.equals(result.get("word"))
                || level==null || !level.matches("[ABC][12]") || !level.equals(result.get("level"))
                || !("lv_"+LocalLexiconMaterial.hash("trial-en|"+word).substring(0,32)).equals(id)
                || !id.equals(result.get("vocabularyId"))
                || !label(result.get("meaningCn")) || !label(result.get("partOfSpeech"))
                || result.containsKey("definitionEn") && !label(result.get("definitionEn"))
                || !(result.get("examples") instanceof List<?> examples) || examples.size()!=2
                || !(result.get("collocations") instanceof List<?> pairs) || pairs.isEmpty()
                || examples.stream().anyMatch(v->!validPair(v,Set.of("en","cn")))
                || pairs.stream().anyMatch(v->!validPair(v,Set.of("text","meaningCn"))))throw unavailable();
        for(String key:List.of("forms","derivations","synonyms","confusables")){
            if(!(result.get(key) instanceof List<?> list) || list.size()>16 ||
                !list.stream().allMatch(PublishedLexicon::label))throw unavailable();
        }
        return result;
    }
}
