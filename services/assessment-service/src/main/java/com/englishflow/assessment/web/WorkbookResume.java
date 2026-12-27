package com.englishflow.assessment.web;

import com.englishflow.assessment.web.AssessmentHttpPrincipals.VerifiedAssessmentPrincipal;
import com.englishflow.assessment.web.B10AssessmentJdbcController.OwnerItem;
import com.englishflow.assessment.web.B10AssessmentJdbcController.OwnerReading;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Returns only a contiguous prefix of primary questions on one current pin.
 * Repairs and Learning assignments never contribute. A completed round is not resumable. */
final class WorkbookResume {
    private WorkbookResume() {}
    private record Entry(String id,String key,long item,String type,String digest,boolean submitted) {}

    static List<String> references(JdbcTemplate jdbc,ObjectMapper mapper,VerifiedAssessmentPrincipal owner,OwnerReading snapshot) {
        var primary=ordered(snapshot);
        List<Entry> rows=jdbc.query("""
                SELECT session_id,idempotency_key,items_json,status,attempt_count,last_attempt_id,last_report_id
                  FROM b10_assessment_session
                 WHERE tenant_id=? AND principal_id=? AND content_code=? AND content_version_id=?
                   AND mode='PRACTICE' AND status IN ('IN_PROGRESS','ASSESSED')
                   AND alternative_content_version_id IS NULL AND alternative_content_code IS NULL
                   AND owner_snapshot_ref=? AND content_epoch=? AND snapshot_hash=?
                   AND LEFT(idempotency_key,14)='workbook-open-'
                   AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP(6))
                 ORDER BY started_at DESC,session_id DESC LIMIT 5
                """,(rs,n)->{
            String id=rs.getString("session_id");
            String key=rs.getString("idempotency_key");
            boolean done="ASSESSED".equals(rs.getString("status"));
            if (!id.matches("asess_[a-f0-9]{32}") || !key.startsWith("workbook-open-")
                    || rs.getInt("attempt_count")!=(done?1:0)
                    || (rs.getString("last_report_id")!=null)!=done
                    || (rs.getString("last_attempt_id")!=null)!=done)throw stale();
            var items=mapper.readValue(rs.getString("items_json"),List.class);
            if(items.size()!=1 || !(items.getFirst() instanceof Map<?,?> item)
                    || !(item.get("itemId") instanceof Number number)
                    || !(item.get("itemType") instanceof String type)
                    || !(item.get("ruleDigest") instanceof String digest)) throw stale();
            return new Entry(id,key,number.longValue(),type,digest,done);
        },owner.tenantId(),owner.subject(),snapshot.contentCode,snapshot.contentVersionId,
            snapshot.snapshotId,snapshot.contentEpoch,snapshot.snapshotHash);
        if(rows.isEmpty()) return List.of();
        var ordered=new ArrayList<Entry>();
        for(var row:rows){
            ordered.addFirst(row);
            if(row.item==primary.getFirst().itemId)break;
        }
        if(ordered.size()>primary.size())return List.of();
        var references=new ArrayList<String>();
        for(int i=0;i<ordered.size();i++){
            var row=ordered.get(i);
            OwnerItem expected=primary.get(i);
            if(row.item!=expected.itemId || !row.digest.equals(expected.ruleDigest) || !row.type.equals(expected.itemType)
                || i<ordered.size()-1&&!row.submitted)return List.of();
            // New clients reuse a per-position key tied to the first session.
            // A second device never joins a continuation from another round.
            if(row.key.startsWith("workbook-open-next-") &&
              !row.key.equals("workbook-open-next-"+ordered.getFirst().id+"-"+i))return List.of();
            references.add(row.id);
        }
        return ordered.size()==primary.size() && ordered.getLast().submitted ? List.of() : List.copyOf(references);
    }

    private static List<OwnerItem> ordered(OwnerReading sheet){
        if(sheet.items.size()!=12&&sheet.items.size()!=15)throw stale();
        var seen=new HashSet<Long>();
        var primary=new ArrayList<OwnerItem>();
        for(int i=0;i<sheet.items.size();i++){
            OwnerItem item=sheet.items.get(i);
            if(item.displayOrder!=i || item.itemId<1 || !seen.add(item.itemId) || item.ruleDigest==null
                    || item.ruleDigest.isBlank() || !(i<9?"GRAMMAR":"READING").equals(item.itemType)) throw stale();
            if(i%3==0)primary.add(item);
        }
        return primary;
    }

    private static ResponseStatusException stale() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"workbook history needs a valid current pin");
    }
}
