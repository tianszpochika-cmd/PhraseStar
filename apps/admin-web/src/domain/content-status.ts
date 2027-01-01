/** Words the editors see for the review status codes of the content service. */
const LABELS: Record<string, string> = {
  DRAFT: '草稿', IN_REVIEW: '审核中', APPROVED: '审核通过', PUBLISHED: '已发布', ARCHIVED: '已归档', REJECTED: '已退回',
}
export function contentStatusText(status: string): string { return LABELS[status] ?? status }
