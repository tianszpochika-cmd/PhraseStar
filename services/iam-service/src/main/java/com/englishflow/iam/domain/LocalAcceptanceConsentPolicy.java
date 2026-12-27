package com.englishflow.iam.domain;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Synthetic documents for loopback acceptance only. Never publishes to the policy database. */
public final class LocalAcceptanceConsentPolicy implements ConsentPolicyPort {
    private static final Map<ConsentType, String> BODIES = Map.of(
            ConsentType.TERMS_OF_SERVICE, "本地验收样例，非正式协议。请只使用合成账号和测试内容，勿提交真实个人资料。",
            ConsentType.PRIVACY_NOTICE, "本地验收样例，非正式隐私政策。测试环境会保存合成账号、同意记录和练习结果，用于核对流程。",
            ConsentType.ADULT_LEARNING, "本地验收样例。仅模拟年满十八岁的学员，确认后可使用规则练习与复习功能，撤回后停止学习访问。");

    @Override
    public ConsentPolicyDescriptor descriptor(ConsentType type) {
        var base = ConsentPolicyDescriptor.localCandidate(type);
        String body = BODIES.get(type);
        if (body == null) return base;
        return new ConsentPolicyDescriptor(type, base.purpose(), new ConsentVersion("local-acceptance-v1"),
                SecretDigests.sha256Hex(body), base.publishedAt(), base.policyVersion(), base.policyDigest(),
                base.requirement(), base.capabilities(), base.withdrawalEffect(), base.revokeSessions(),
                base.policyRef(), base.runtimeStatus());
    }

    @Override
    public Optional<List<ActivePublishedDocument>> activePublishedDocuments() {
        return Optional.of(BODIES.entrySet().stream()
                .map(entry -> new ActivePublishedDocument(descriptor(entry.getKey()), entry.getValue()))
                .toList());
    }
}
