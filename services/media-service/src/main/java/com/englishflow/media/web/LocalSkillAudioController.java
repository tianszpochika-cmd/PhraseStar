package com.englishflow.media.web;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** L55: immutable, operator-pinned synthetic PCM. There is no upload surface,
 * user-controlled file name, arbitrary text synthesis, cache or redirect. */
@RestController
@RequestMapping("/internal/v1/media/local-skill-audio")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="media.local.skill.audio.enabled",havingValue="true")
public final class LocalSkillAudioController {
    private static final String HASH="[a-f0-9]{64}";
    private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();
    private final ObjectMapper mapper;
    private final Path directory;
    private final Map<String,Clip> clips;
    private record Clip(String kind,String ref,String contentDigest,String wavDigest,int bytes) {}

    LocalSkillAudioController(ObjectMapper mapper,
            @Value("${MEDIA_LOCAL_SKILL_AUDIO_DIRECTORY}") String directory,
            @Value("${MEDIA_LOCAL_SKILL_AUDIO_DIGEST}") String digest) throws IOException {
        this.mapper=mapper;
        this.directory=Path.of(directory).normalize();
        requireDirectory(this.directory);
        byte[] manifest=read(this.directory.resolve("manifest.tsv"),2_000_000);
        if(!sha(manifest).equals(digest)) throw new IOException("unverified audio inventory");
        var map=new HashMap<String,Clip>();
        var keys=new HashSet<String>();
        for(var line:new String(manifest,StandardCharsets.UTF_8).lines().toList()) {
            String[] f=line.split("\t",-1);
            if(f.length!=6 || !f[0].matches(HASH) || !f[1].matches("WORD|SOUND|PAIR|REFERENCE|COURSE")
                    || !f[2].matches("[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}") || !f[3].matches(HASH) || !f[4].matches(HASH)
                    || !f[5].matches("[1-9][0-9]{3,6}") || !keys.add(f[1]+"|"+f[2])
                    || !sha(("LOCAL_SKILL_AUDIO_V1|"+f[1]+"|"+f[2]+"|"+f[3]).getBytes(StandardCharsets.UTF_8)).equals(f[0]))
                throw new IOException("invalid audio entry");
            int bytes=Integer.parseInt(f[5]);
            if(bytes<=2248 || bytes>5292044 || map.put(f[0],new Clip(f[1],f[2],f[3],f[4],bytes))!=null)
                throw new IOException("invalid local audio inventory");
        }
        if(map.isEmpty() || map.size()>10000) throw new IOException("unexpected inventory size");
        this.clips=Map.copyOf(map);
    }
    private static void requireDirectory(Path dir) throws IOException {
        if(!dir.isAbsolute() || dir.getParent()==null || dir.getParent().getFileName()==null
                || !".runtime".equals(dir.getParent().getFileName().toString())
                || !dir.getFileName().toString().matches("local-skill-audio-[0-9a-f]{12}")
                || !Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS)
                || !Files.isDirectory(dir.getParent(),LinkOption.NOFOLLOW_LINKS))
            throw new IOException("invalid audio location");
    }
    private static byte[] read(Path path,int max) throws IOException {
        requireDirectory(path.getParent());
        if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS) || Files.size(path)>max) throw new IOException("clip unavailable");
        try(var input=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)) {
            byte[] bytes=input.readNBytes(max+1);
            if(bytes.length>max) throw new IOException("oversize");
            return bytes;
        }
    }
    private static String sha(byte[] data) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)); }
        catch(java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private void granted(JwtAuthenticationToken jwt,String id,Clip clip) {
        var url=URI.create("http://127.0.0.1:18089/internal/v1/content/learner/local-skill-audio/"+id+
                "?kind="+clip.kind()+"&ref="+clip.ref());
        var request=HttpRequest.newBuilder(url).GET().timeout(Duration.ofSeconds(4))
                .header("Authorization","Bearer "+jwt.getToken().getTokenValue()).build();
        try {
            var response=http.send(request,HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(),8192));
            if(Set.of(401,403,404).contains(response.statusCode()))throw new ResponseStatusException(HttpStatus.valueOf(response.statusCode()));
            if(response.statusCode()!=200) throw unavailable();
            var result=mapper.readTree(response.body()).path("data");
            if(!id.equals(result.path("clipId").asString()) || !clip.contentDigest().equals(result.path("contentDigest").asString()))
                throw unavailable();
        } catch(InterruptedException e) { Thread.currentThread().interrupt(); throw unavailable(); }
        catch(IOException | tools.jackson.core.JacksonException e) { throw unavailable(); }
    }

    @GetMapping("/{clipId}")
    public ResponseEntity<Map<String,Object>> play(Authentication authentication,@PathVariable String clipId) {
        var owner=MediaHttpPrincipals.requireJwt(authentication);
        if(!(authentication instanceof JwtAuthenticationToken jwt) || !owner.roles().contains("learner")
                || !owner.permissions().contains("media:read") || "service".equals(jwt.getToken().getClaimAsString("token_type"))
                || !"PASSED".equals(jwt.getToken().getClaimAsString("adult_gate"))
                || !"GRANTED".equals(jwt.getToken().getClaimAsString("consent_state"))
                || !"ACTIVE".equals(jwt.getToken().getClaimAsString("account_status")))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        if(!clipId.matches(HASH)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var clip=clips.get(clipId);
        if(clip==null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        granted(jwt,clipId,clip);
        try {
            var bytes=read(directory.resolve(clipId+".wav"),clip.bytes());
            if(bytes.length!=clip.bytes() || !sha(bytes).equals(clip.wavDigest()) || !canonical(bytes)) throw unavailable();
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",Map.of(
                    "clipId",clipId,"contentDigest",clip.contentDigest(),"language","en-US","format","audio/wav",
                    "wavBase64",Base64.getEncoder().encodeToString(bytes))));
        } catch(IOException unknown) { throw unavailable(); }
    }

    static boolean canonical(byte[] data) {
        if(data.length<=2248 || data.length>5292044 || data.length%2!=0) return false;
        var view=ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        return new String(data,0,4,StandardCharsets.US_ASCII).equals("RIFF") && view.getInt(4)==data.length-8
                && new String(data,8,8,StandardCharsets.US_ASCII).equals("WAVEfmt ") && view.getInt(16)==16
                && view.getShort(20)==1 && view.getShort(22)==1 && view.getInt(24)==22050
                && view.getInt(28)==44100 && view.getShort(32)==2 && view.getShort(34)==16
                && new String(data,36,4,StandardCharsets.US_ASCII).equals("data") && view.getInt(40)==data.length-44;
    }

    private static ResponseStatusException unavailable() { return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE); }
}
