package com.englishflow.content.web;

import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Internal only. Each playback checks the original current publication with
 * the verified learner identity. No reference or transcript comes back. */
@RestController
@RequestMapping("/internal/v1/content/learner/local-skill-audio")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="media.local.skill.audio.enabled",havingValue="true")
public final class LocalSkillAudioAuthorizationController {
    private final ObjectProvider<PublishedLexicon> lexicon;
    private final ObjectProvider<LocalPracticeContent> practice;
    LocalSkillAudioAuthorizationController(ObjectProvider<PublishedLexicon> lexicon,ObjectProvider<LocalPracticeContent> practice) {
        this.lexicon=lexicon;
        this.practice=practice;
    }

    @GetMapping("/{clipId}")
    public ResponseEntity<Map<String,Object>> authorize(Authentication authentication,@PathVariable String clipId,
            @RequestParam String kind,@RequestParam String ref) {
        ContentHttpPrincipals.requireLearnerRead(authentication);
        if(!clipId.matches("[0-9a-f]{64}") || !ref.matches("[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}")
                || !kind.matches("WORD|SOUND|PAIR|REFERENCE|COURSE")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        String source;
        if("WORD".equals(kind)) {
            var current=lexicon.getIfAvailable();
            if(current==null) throw LocalPracticeContent.missing();
            var entry=current.byId(ref).orElseThrow(LocalPracticeContent::missing);
            source=String.valueOf(entry.get("word"));
            if(!ref.equals(entry.get("vocabularyId")) || !ref.equals("lv_"+LocalPracticeContent.digest("trial-en|"+source).substring(0,32)))
                throw LocalPracticeContent.missing();
        } else {
            var material=practice.getIfAvailable();
            if(material==null) throw LocalPracticeContent.missing();
            source=material.sourceText(kind,ref);
        }
        var grant=LocalPracticeContent.clip(kind,ref,source);
        if(!clipId.equals(grant.get("clipId"))) throw LocalPracticeContent.missing();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",grant));
    }
}
