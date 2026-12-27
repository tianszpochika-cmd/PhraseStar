package com.englishflow.assessment.adapter.content;

import com.englishflow.assessment.domain.LocalGrammarMaterials;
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

/** Always re-check rights with the existing assessment workload, including replays. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name={"assessment.local.grammar.enabled","assessment.persistence.enabled"}, havingValue="true")
public final class HttpLocalGrammarMaterials implements Supplier<LocalGrammarMaterials> {
    private final URI source;
    private final ObjectMapper mapper;
    private final Supplier<String> token;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    public HttpLocalGrammarMaterials(ObjectMapper mapper,
            @Value("${assessment.placement.score.content-base-url:http://127.0.0.1:18089}") String origin,
            @Qualifier("assessmentOwnerWorkloadToken") ObjectProvider<Supplier<String>> tokens) {
        if (!origin.matches("http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}/?")) throw new IllegalArgumentException("loopback only");
        this.source = URI.create(origin).resolve("/internal/v1/content/local-grammar-materials/" + LocalGrammarMaterials.VERSION);
        this.mapper = mapper;
        this.token = tokens.getIfAvailable(() -> () -> "");
    }

    @Override public LocalGrammarMaterials get() {
        try {
            String credential = token.get();
            if (credential==null || credential.isBlank()) throw unavailable();
            var request = HttpRequest.newBuilder(source).timeout(Duration.ofSeconds(5))
                    .header("Accept","application/json").header("Authorization","Bearer " + credential).GET().build();
            var response = http.send(request, HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(),262144));
            if ((response.statusCode()==401 || response.statusCode()==403) && token instanceof IamServiceTokenSupplier iam) {
                iam.invalidate();
            }
            if (response.statusCode()!=200) throw unavailable();
            var data = mapper.readTree(response.body()).path("data");
            if (!data.isObject()) throw unavailable();
            return mapper.treeToValue(data,LocalGrammarMaterials.class);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (java.io.IOException | RuntimeException failed) {
            throw unavailable();
        }
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"grammar edition unavailable");
    }
}
