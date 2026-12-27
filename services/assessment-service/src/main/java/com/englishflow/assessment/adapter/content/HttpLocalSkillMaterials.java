package com.englishflow.assessment.adapter.content;

import com.englishflow.assessment.domain.LocalSkillMaterials;
import com.englishflow.assessment.domain.LocalSkillPhonetics;
import com.englishflow.assessment.domain.LocalPracticeSource;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.function.Supplier;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Only the configured assessment service credential reaches the loopback material endpoint. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = {"assessment.local.skills.enabled", "assessment.persistence.enabled"}, havingValue = "true")
public final class HttpLocalSkillMaterials implements Supplier<LocalSkillMaterials> {
    private final URI source;
    private final ObjectMapper mapper;
    private final Supplier<String> token;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    public HttpLocalSkillMaterials(ObjectMapper mapper,
            @Value("${assessment.placement.score.content-base-url:http://127.0.0.1:18089}") String origin,
            @Qualifier("assessmentOwnerWorkloadToken") ObjectProvider<Supplier<String>> tokens) {
        if (!origin.matches("http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/?")) {
            throw new IllegalArgumentException("local skills require a loopback content origin");
        }
        this.source = URI.create(origin).resolve("/internal/v1/content/local-skill-materials/" + LocalSkillMaterials.VERSION);
        this.mapper = mapper;
        this.token = tokens.getIfAvailable(() -> () -> "");
    }

    @Override
    public LocalSkillMaterials get() {
        try {
            return mapper.treeToValue(load(source),LocalSkillMaterials.class);
        } catch (RuntimeException failed) {
            throw unavailable();
        }
    }

    public com.englishflow.assessment.domain.LocalSkillRepairs repairs() {
        try {
            var payload = load(URI.create(source + "?include=repairs"));
            if (!(payload instanceof tools.jackson.databind.node.ObjectNode data)) throw unavailable();
            var repairs = data.remove("repairs");
            var original = mapper.treeToValue(data,LocalSkillMaterials.class);
            return new com.englishflow.assessment.domain.LocalSkillRepairs(original,
                    mapper.treeToValue(repairs,com.englishflow.assessment.domain.LocalSkillRepairs.Bundle.class));
        } catch (RuntimeException failed) {
            throw unavailable();
        }
    }

    public LocalSkillPhonetics phonetics() {
        try {
            var payload = load(URI.create(source + "?include=phonetics"));
            if (!LocalSkillMaterials.VERSION.equals(payload.path("version").asString())
                    || !"LOCAL_SYNTHETIC_ONLY".equals(payload.path("scope").asString())) throw unavailable();
            return mapper.treeToValue(payload.path("phonetics"),LocalSkillPhonetics.class);
        } catch (RuntimeException failed) {
            throw unavailable();
        }
    }

    private tools.jackson.databind.JsonNode load(URI url) {
        return load(url,65536);
    }

    public LocalPracticeSource practice(String code) {
        if(code!=null && !LocalPracticeSource.validCode(code)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        try {
            var url=URI.create(source+"?include=practice"+(code==null?"":"&courseCode="+code));
            var payload=load(url,196608);
            if (!LocalSkillMaterials.VERSION.equals(payload.path("version").asString())
                    || !"LOCAL_SYNTHETIC_ONLY".equals(payload.path("scope").asString())) throw unavailable();
            var practice=mapper.treeToValue(payload.path("practice"),LocalPracticeSource.class);
            if(code!=null && (practice.course()==null || !code.equals(practice.course().courseCode()))) throw unavailable();
            return practice;
        } catch(ResponseStatusException issued) { throw issued; }
        catch(RuntimeException invalid) { throw unavailable(); }
    }

    private tools.jackson.databind.JsonNode load(URI url,int maxBytes) {
        try {
            String bearer = token.get();
            if (bearer == null || bearer.isBlank()) throw unavailable();
            var request = HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(4))
                    .header("Accept","application/json").header("Authorization","Bearer " + bearer).GET().build();
            var response = http.send(request,HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(),maxBytes));
            if (response.statusCode() == 401 || response.statusCode() == 403) {
                if (token instanceof IamServiceTokenSupplier iam) iam.invalidate();
            }
            if (maxBytes>65536 && response.statusCode()==404) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            if (response.statusCode() != 200) throw unavailable();
            var payload = mapper.readTree(response.body()).path("data");
            if (!payload.isObject()) throw unavailable();
            return payload;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (ResponseStatusException issued) { throw issued; }
        catch (java.io.IOException | RuntimeException failed) {
            throw unavailable();
        }
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"local skill materials unavailable");
    }
}
