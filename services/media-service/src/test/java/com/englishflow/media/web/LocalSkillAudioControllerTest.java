package com.englishflow.media.web;

import static org.junit.jupiter.api.Assertions.*;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

class LocalSkillAudioControllerTest {
    @Test void codecRequiresBoundedMonoPcmAndExactFrameSizes() {
        byte[] clip=new byte[44144];
        ByteBuffer.wrap(clip).order(ByteOrder.LITTLE_ENDIAN).put("RIFF".getBytes()).putInt(44136)
                .put("WAVEfmt ".getBytes()).putInt(16).putShort((short)1).putShort((short)1)
                .putInt(22050).putInt(44100).putShort((short)2).putShort((short)16)
                .put("data".getBytes()).putInt(44100);
        assertTrue(LocalSkillAudioController.canonical(clip));
        for(int offset:List.of(0,4,8,12,16,20,22,24,28,32,34,36,40)) {
            byte[] copy=clip.clone();
            copy[offset]^=1;
            assertFalse(LocalSkillAudioController.canonical(copy));
        }
        assertFalse(LocalSkillAudioController.canonical(new byte[2]));
    }
    private static String digest(byte[] data) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    }
    @Test void identityAndConsentAreCheckedBeforeAnyContentRequest(@TempDir Path tmp) throws Exception {
        var path=Files.createDirectories(tmp.resolve(".runtime/local-skill-audio-112233445566"));
        String id="1411b5d2cbee733f214e8144d68da392577ea964bb32345d0653c9f26dda3549";
        String line=id+"\tSOUND\t60101\t"+digest("leaf".getBytes())+"\t"+"a".repeat(64)+"\t3000\n";
        var file=Files.writeString(path.resolve("manifest.tsv"),line);
        var hash=digest(Files.readAllBytes(file));
        var mapper=new ObjectMapper();
        assertThrows(IOException.class,()->new LocalSkillAudioController(mapper,path.toString(),"0".repeat(64)));
        var audio=new LocalSkillAudioController(mapper,path.toString(),hash);
        assertEquals(401,assertThrows(ResponseStatusException.class,()->audio.play(null,id)).getStatusCode().value());
        for(String omitted:List.of("media","adult","consent","role","account","tenant","service")) {
            var token=Jwt.withTokenValue("synthetic").header("alg","RS256").subject("synthetic")
                    .claim("token_type",omitted.equals("service")?"service":"access")
                    .claim("consent_state",omitted.equals("consent")?"REVOKED":"GRANTED")
                    .claim("adult_gate",omitted.equals("adult")?"PENDING":"PASSED")
                    .claim("account_status",omitted.equals("account")?"INACTIVE":"ACTIVE")
                    .claim("tenant_id",omitted.equals("tenant")?"other":"platform")
                    .claim("roles",List.of(omitted.equals("role")?"other":"learner"))
                    .claim("permissions",List.of(omitted.equals("media")?"other":"media:read")).build();
            assertEquals(403,assertThrows(ResponseStatusException.class,
                    ()->audio.play(new JwtAuthenticationToken(token,List.of()),id)).getStatusCode().value());
        }
        Files.writeString(file,line+line);
        String repeated=digest(Files.readAllBytes(file));
        assertThrows(IOException.class,()->new LocalSkillAudioController(mapper,path.toString(),repeated));
    }
}
