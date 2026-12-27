package com.englishflow.adminops.web;

import com.englishflow.adminops.closure.It7ClosureStudio;
import com.englishflow.adminops.domain.AdminPrincipal;
import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.security.AdminOpsAuthenticationToken;
import com.englishflow.adminops.support.SupportAction;
import com.englishflow.adminops.support.SupportConversation;
import com.englishflow.adminops.support.LocalTicketFiles;
import com.englishflow.adminops.support.SupportTicketResult;
import com.englishflow.adminops.support.SupportTicketService;
import com.englishflow.adminops.support.SupportTicketView;
import com.englishflow.adminops.support.TicketCategory;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping({"/internal/v1/admin-ops/support", "/internal/v1/admin-ops"})
public final class SupportController {

    private final SupportTicketService service;
    private It7ClosureStudio closureStudio;
    @Autowired
    private TicketCursorCodec ticketCursors;
    @Autowired(required = false)
    private LocalTicketFiles localFiles;

    public SupportController(SupportTicketService service) {
        this.service = service;
    }

    @Autowired
    void setClosureStudio(It7ClosureStudio closureStudio) {
        this.closureStudio = closureStudio;
    }

    @PostMapping("/tickets")
    public Map<String, Object> create(
            @RequestBody B13SupportTicketCreateRequest body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request) {
        // Hash-only tickets stay refuse-closed: staff would otherwise "succeed" with nothing to read.
        // Create here needs a verified media-service attachment; plain text goes to /text-tickets.
        if (body == null || body.toDraft().attachments().isEmpty()) {
            throw workflowUnavailable();
        }
        SupportTicketResult result = service.create(requirePrincipal(), body.toDraft(), idempotencyKey,
                request == null ? null : request.getHeader("X-Trace-Id"));
        return AdminOpsHttpSupport.envelope(ticketView(result.ticket()), request);
    }

    @GetMapping("/tickets")
    public Map<String, Object> list(
            @RequestParam(defaultValue = "false") boolean includeAll,
            @RequestParam(required = false) String projection,
            HttpServletRequest request) {
        if ("it7".equals(projection)) {
            return closureBoard(request);
        }
        AdminPrincipal current = requirePrincipal();
        boolean all = request.getRequestURI().endsWith("/admin-ops/tickets");
        if (!all && includeAll) {
            throw new AdminOpsException("SUPPORT_SCOPE_DENIED", "learner scope required", 403, false);
        }
        String size = parameter(request, "pageSize");
        if (size == null) size = parameter(request, "limit");
        if (size != null && !size.matches("[1-9][0-9]{0,2}")) {
            throw AdminOpsException.invalid("SUPPORT_PAGE_SIZE_INVALID", "invalid ticket page size");
        }
        int pageSize = size == null ? 20 : Integer.parseInt(size);
        String after = ticketCursors.decode(current, all, parameter(request, "cursor"));
        var page = service.page(current, all, after, pageSize);
        boolean more = page.size() > pageSize;
        String next = more ? ticketCursors.encode(current, all, page.get(pageSize - 1).ticketId()) : null;
        var selected=page.stream().limit(pageSize).toList();
        Map<String,LocalTicketFiles.ReplySummary> replies=!all && localFiles!=null
                ? localFiles.replySummaries(SecurityContextHolder.getContext().getAuthentication(),selected.stream()
                    .filter(SupportTicketView::textContent).map(SupportTicketView::ticketId).toList())
                : Map.of();
        List<Map<String, Object>> items = selected.stream().map(ticket->{
            var view=ticketView(ticket);
            var summary=replies.get(ticket.ticketId());
            if(summary!=null) {
                view.put("unreadReplies",summary.unreadReplies());
                if(summary.latestReplyId()!=null) view.put("latestReplyId",summary.latestReplyId());
            }
            return view;
        }).toList();
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("items", items);
        data.put("nextCursor", next);
        if (closureStudio != null) {
            It7ClosureStudio.Actor actor = current == null
                    ? It7ClosureStudio.Actor.anonymous()
                    : new It7ClosureStudio.Actor(current.subjectId(), true, current.permissions());
            It7ClosureStudio.Result result = closureStudio.handle(actor, "BOARD", Map.of());
            if (result.status() < 400 && result.data() != null) {
                data.put("ticketCopy", result.data().get("ticketCopy"));
                data.put("supportNumber", result.data().get("supportNumber"));
                data.put("privacy", result.data().get("privacy"));
                data.put("auditVisible", false);
                data.put("auditSharedWithLearner", false);
            }
        }
        var response = AdminOpsHttpSupport.envelope(data, request);
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("service", "admin-ops-service");
        meta.put("schemaVersion", "admin-ops.api.v1");
        meta.put("requestId", response.get("requestId"));
        meta.put("traceId", AdminOpsHttpSupport.traceId(request));
        meta.put("apiVersion", "v1");
        meta.put("serverTime", java.time.Instant.now());
        meta.put("hasMore", more);
        meta.put("nextCursor", next);
        meta.put("pageSize", pageSize);
        response.put("meta", meta);
        return response;
    }

    private static String parameter(HttpServletRequest request, String key) {
        String[] values = request.getParameterValues(key);
        if (values == null) return null;
        if (values.length != 1 || values[0].isBlank()) {
            throw AdminOpsException.invalid("SUPPORT_PAGE_INVALID", "invalid pagination parameter");
        }
        return values[0];
    }

    @GetMapping("/tickets/{ticketId}")
    public Map<String, Object> get(@PathVariable String ticketId, HttpServletRequest request) {
        boolean staff = staffRoute(request);
        return AdminOpsHttpSupport.envelope(ticketView(service.detail(requirePrincipal(), ticketId, staff)), request);
    }

    /** Text a learner writes to support (ADR-0034). */
    public record TextTicketRequest(String categoryCode, String message) {
        @Override
        public String toString() {
            return "TextTicketRequest[" + categoryCode + "]";
        }
    }

    public record TextMessageRequest(String message) {
        @Override
        public String toString() {
            return "TextMessageRequest[]";
        }
    }

    @PostMapping("/text-tickets")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createText(
            @RequestBody TextTicketRequest body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request) {
        TicketCategory category;
        try {
            category = TicketCategory.valueOf(String.valueOf(body.categoryCode()));
        } catch (IllegalArgumentException exception) {
            throw AdminOpsException.invalid("SUPPORT_TICKET_ENUM_INVALID", "categoryCode is not allowlisted");
        }
        return conversation(service.createText(requirePrincipal(), category, body.message(), idempotencyKey,
                request.getHeader("X-Trace-Id")), false, request);
    }

    @GetMapping("/tickets/{ticketId}/conversation")
    public Map<String, Object> conversation(@PathVariable String ticketId, HttpServletRequest request) {
        boolean staff = staffRoute(request);
        return conversation(service.conversation(requirePrincipal(), ticketId, staff), staff, request);
    }

    @PostMapping("/tickets/{ticketId}/conversation")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> reply(
            @PathVariable String ticketId,
            @RequestBody TextMessageRequest body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request) {
        boolean staff = staffRoute(request);
        return conversation(service.reply(requirePrincipal(), ticketId, staff, body.message(), idempotencyKey,
                request.getHeader("X-Trace-Id")), staff, request);
    }

    /** The Gateway maps learner and staff paths to different prefixes; the role never comes from the client. */
    private static boolean staffRoute(HttpServletRequest request) {
        return request.getRequestURI().contains("/admin-ops/tickets/");
    }

    private static Map<String, Object> conversation(
            SupportConversation conversation, boolean staff, HttpServletRequest request) {
        SupportTicketView ticket = conversation.ticket();
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("ticketId", ticket.ticketId());
        view.put("categoryCode", ticket.category().name());
        view.put("state", ticket.state().name());
        view.put("priority", ticket.priority().name());
        view.put("createdAt", conversation.createdAt());
        view.put("slaDueAt", ticket.slaDueAt());
        view.put("version", ticket.version());
        view.put("canReply", conversation.canReply());
        if (staff) view.put("requesterRef", ticket.requesterRef());
        view.put("messages", conversation.messages().stream().map(message -> Map.of(
                "messageId", message.messageId(), "author", message.author().name(),
                "body", message.body(), "createdAt", message.createdAt())).toList());
        return AdminOpsHttpSupport.envelope(view, request);
    }

    @PostMapping("/tickets/{ticketId}/transitions/prepare")
    public Map<String, Object> prepareTransition(
            @PathVariable String ticketId,
            @RequestBody SupportAction action,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request) {
        SupportTicketService.requireIdempotencyKey(idempotencyKey);
        SupportTicketView ticket = service.get(requirePrincipal(), ticketId);
        requireVerifiedContent(ticket);
        return AdminOpsHttpSupport.envelope(
                service.prepareTransition(requirePrincipal(), ticketId, action), request);
    }

    @PostMapping("/tickets/{ticketId}/transitions")
    public Map<String, Object> transition(
            @PathVariable String ticketId,
            @RequestBody SupportAction action,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestHeader(value = "X-Confirmation-Token", required = false) String confirmationToken,
            HttpServletRequest request) {
        SupportTicketView ticket = service.get(requirePrincipal(), ticketId);
        requireVerifiedContent(ticket);
        SupportTicketResult result = service.transition(requirePrincipal(), ticketId, action, idempotencyKey,
                confirmationToken, request == null ? null : request.getHeader("X-Trace-Id"));
        return AdminOpsHttpSupport.envelope(ticketView(result.ticket()), request);
    }

    /** Internal: executed by workflow-service manual recovery (TICKET/REOPEN) with the executor's token. */
    @PostMapping("/tickets/{ticketId}/recovery-reopen")
    public Map<String, Object> recoveryReopen(
            @PathVariable String ticketId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            HttpServletRequest request) {
        String recoveryId = idempotencyKey != null && idempotencyKey.startsWith("recovery-")
                ? idempotencyKey.substring("recovery-".length()) : null;
        SupportTicketResult result = service.recoveryReopen(requirePrincipal(), ticketId, recoveryId,
                request == null ? null : request.getHeader("X-Trace-Id"));
        Map<String, Object> view = ticketView(result.ticket());
        view.put("replayed", result.replayed());
        view.put("auditId", result.auditId());
        return AdminOpsHttpSupport.envelope(view, request);
    }

    private Map<String, Object> closureBoard(HttpServletRequest request) {
        if (closureStudio == null) {
            throw new AdminOpsException("CLOSURE_UNAVAILABLE", "closure desk is not available", 503, false);
        }
        AdminPrincipal current = principal();
        It7ClosureStudio.Actor actor = current == null
                ? It7ClosureStudio.Actor.anonymous()
                : new It7ClosureStudio.Actor(current.subjectId(), true, current.permissions());
        It7ClosureStudio.Result result = closureStudio.handle(actor, "BOARD", Map.of());
        if (result.status() >= 400) {
            String code = String.valueOf(result.error().get("code"));
            String message = String.valueOf(result.error().get("message"));
            throw new AdminOpsException(code, message, result.status(), false);
        }
        return AdminOpsHttpSupport.envelope(result.data(), request);
    }

    private static AdminOpsException workflowUnavailable() {
        return new AdminOpsException("SUPPORT_CONTENT_REFERENCE_UNAVAILABLE",
                "verified support content references are not available", 503, false);
    }

    private static AdminPrincipal principal() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication instanceof AdminOpsAuthenticationToken token && token.isAuthenticated()) {
            return token.adminPrincipal();
        }
        return null;
    }

    private static Map<String, Object> ticketView(SupportTicketView ticket) {
        boolean verified = hasVerifiedContent(ticket);
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("ticketId", ticket.ticketId());
        view.put("categoryCode", ticket.category().name());
        view.put("state", ticket.state().name());
        view.put("priority", ticket.priority().name());
        view.put("slaDueAt", ticket.slaDueAt());
        view.put("redactionVersion", ticket.textContent() ? "support.text.v1" : verified ? "media.ref.v1" : "legacy.metadata.v1");
        view.put("slaState", ticket.slaStatus().name());
        view.put("workflowVersion", ticket.textContent() ? "TEXT_V1" : verified ? "VERIFIED_CONTENT_V1" : "LEGACY_HASH_ONLY");
        view.put("actionable", verified);
        view.put("attachmentCount", ticket.attachments().size());
        view.put("version", ticket.version());
        if (!verified) {
            view.put("unavailableReason", "这张历史工单没有保存问题内容，只能查看，不能回复或关闭。");
        }
        return view;
    }

    private static void requireVerifiedContent(SupportTicketView ticket) {
        if (!hasVerifiedContent(ticket)) {
            throw workflowUnavailable();
        }
    }

    private static boolean hasVerifiedContent(SupportTicketView ticket) {
        return ticket != null && (ticket.textContent() || !ticket.attachments().isEmpty());
    }

    private static AdminPrincipal requirePrincipal() {
        AdminPrincipal current = principal();
        if (current == null) {
            throw new AdminOpsException("ADMIN_UNAUTHENTICATED", "authentication is required", 401, false);
        }
        return current;
    }
}
