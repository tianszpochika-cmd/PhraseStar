package com.englishflow.iam.adapter.mail;

import com.englishflow.iam.domain.PasswordResetDelivery;
import com.englishflow.iam.domain.PasswordResetDeliveryPort;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Instant;

/** ADR-0038. Never accept a remote relay, dynamic mail headers, or a real recipient.
 * This adapter is registered only for an explicitly enabled local acceptance profile. */
public final class LocalMailpitDelivery implements PasswordResetDeliveryPort {
    private static final int PORT = 18027;

    @Override public boolean provisioned() { return true; }

    @Override
    public void deliver(PasswordResetDelivery delivery) {
        if (!delivery.rawToken().matches("[A-Za-z0-9_-]{64}")) throw new IllegalArgumentException("invalid reset");
        transmit(delivery.identifier(),"Password reset","Enter the code below on the password reset page.",
                delivery.rawToken(),delivery.expiresAt());
    }

    public static boolean accepts(String identifier) {
        return identifier!=null && identifier.matches("lab-[a-z0-9-]{1,24}-[a-f0-9]{10}@local[.]invalid");
    }

    public void confirmation(String identifier,String code,Instant expiresAt) {
        if (code==null || !code.matches("[0-9]{8}")) throw new IllegalArgumentException("invalid code");
        transmit(identifier,"Confirm email","Use this code to verify the email address of your signed-in account.",
                code,expiresAt);
    }

    private void transmit(String identifier,String subject,String instruction,String value,Instant expiresAt) {
        if (!accepts(identifier)) {
            throw new IllegalArgumentException("synthetic mail only");
        }
        try (var socket = new Socket()) {
            socket.connect(new InetSocketAddress(InetAddress.getByAddress(new byte[]{127,0,0,1}),PORT),2000);
            socket.setSoTimeout(2500);
            var in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
            var out = new BufferedWriter(new OutputStreamWriter(socket.getOutputStream(),StandardCharsets.US_ASCII));
            expect(in,220);
            send(out,"HELO localhost");
            expect(in,250);
            send(out,"MAIL FROM:<no-reply@local.invalid>");
            expect(in,250);
            send(out,"RCPT TO:<" + identifier + ">");
            expect(in,250);
            send(out,"DATA");
            expect(in,354);
            send(out,"From: PhraseStar Local <no-reply@local.invalid>\r\n"
                    + "To: <" + identifier + ">\r\n"
                    + "Subject: [PhraseStar local] " + subject + "\r\n"
                    + "Content-Type: text/plain; charset=us-ascii\r\n\r\n"
                    + "Synthetic local account only. " + instruction + "\r\n"
                    + value + "\r\nExpires: " + expiresAt + "\r\n.");
            expect(in,250);
            send(out,"QUIT");
        } catch (IOException failed) {
            // No nested transport errors. SMTP responses may contain identifiers.
            throw new IllegalStateException("local acceptance mailbox unavailable");
        }
    }

    private static void expect(BufferedReader in,int code) throws IOException {
        String value=in.readLine();
        if (value==null || !value.startsWith(code+" ")) throw new IOException();
    }

    private static void send(BufferedWriter out,String line) throws IOException {
        out.write(line);
        out.write("\r\n");
        out.flush();
    }
}
