package com.englishflow.assessment.web;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

/** B10 CHOICE on a single published workbook item. This adapter only verifies
 * shape and consistency. The content owner still grades the pinned option. */
record WorkbookChoice(List<Map<String,Object>> submissions,String digest) {
    private static final JsonMapper JSON=JsonMapper.builder().build();
    private static final Set<String> ITEM=Set.of("itemId","sequence","responseType","selectedOptionIds","responseDigest");
    private static final Set<String> REQUEST=Set.of("expectedStateVersion","submissionId","submissionDigest","items","clientEventId");

    static boolean isFlat(Map<String,Object> body,List<Map<String,Object>> rows) {
        return body.containsKey("submissionDigest") || rows.stream().anyMatch(row ->
            row.containsKey("responseDigest") || row.containsKey("responseType") || row.containsKey("selectedOptionIds"));
    }

    static WorkbookChoice verify(Map<String,Object> body) {
        if (!REQUEST.containsAll(body.keySet()) || !positive(body.get("expectedStateVersion"))
                || !(body.get("submissionId") instanceof String id) || !id.matches("sub_[A-Za-z0-9._:-]{8,127}")
                || body.containsKey("clientEventId") && (!(body.get("clientEventId") instanceof String ref)
                    || ref.length()<8 || ref.length()>96)
                || !(body.get("items") instanceof List<?> rows) || rows.size()!=1
                || !(rows.getFirst() instanceof Map<?,?> row) || !ITEM.equals(row.keySet())
                || !positive(row.get("itemId")) || !Integer.valueOf(0).equals(row.get("sequence"))
                || !"CHOICE".equals(row.get("responseType"))
                || !(row.get("selectedOptionIds") instanceof List<?> options) || options.size()!=1
                || !(options.getFirst() instanceof String selected) || !selected.matches("[a-z][a-z0-9._:-]{0,63}")) {
            throw invalid();
        }
        // The canonical order is shared by the two clients. Ignore transport key order.
        Map<String,Object> canonical=new LinkedHashMap<>();
        for(String field:List.of("itemId","sequence","responseType","selectedOptionIds")) {
            canonical.put(field,row.get(field));
        }
        String answer=B10AssessmentJdbcController.sha256(JSON.writeValueAsString(canonical));
        if (!answer.equals(row.get("responseDigest"))) throw invalid();
        canonical.put("responseDigest",answer);
        String digest=B10AssessmentJdbcController.sha256(JSON.writeValueAsString(List.of(canonical)));
        if (!digest.equals(body.get("submissionDigest"))) throw invalid();
        return new WorkbookChoice(List.of(Map.of("itemId",row.get("itemId"),"sequence",0,
                "response",Map.of("responseType","CHOICE","selectedOptionIds",List.of(selected)))),digest);
    }

    private static boolean positive(Object id) {
        return (id instanceof Integer || id instanceof Long) && ((Number)id).longValue()>0;
    }
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"invalid workbook choice or digest");
    }
}
