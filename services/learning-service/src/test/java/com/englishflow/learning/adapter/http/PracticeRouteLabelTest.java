package com.englishflow.learning.adapter.http;

import java.net.URI;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class PracticeRouteLabelTest {
    @Test void identifiesOnlyTheOperation() {
        for (String suffix:new String[]{"","?sensitive=test-only"}) {
            var base="http://127.0.0.1/internal/v1/";
            assertEquals("assessment.session",VerifiedPracticeUpstreams.routeLabel(URI.create(base+"assessment/sessions/example"+suffix)));
            assertEquals("assessment.open",VerifiedPracticeUpstreams.routeLabel(URI.create(base+"assessment/sessions"+suffix)));
            assertEquals("assessment.report",VerifiedPracticeUpstreams.routeLabel(URI.create(base+"assessment/reports/example"+suffix)));
            assertEquals("content.plan-items",VerifiedPracticeUpstreams.routeLabel(URI.create(base+"content/placement-bank/plan-items"+suffix)));
            assertEquals("other",VerifiedPracticeUpstreams.routeLabel(URI.create(base+"other/private"+suffix)));
        }
    }
}
