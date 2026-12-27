// Only the exact developer-owned pack is selected. IAM and the content
// service still authorize every read or mutation.
export function localDraftPack(section:'items'|'lexemes'):string|undefined {
  if (!import.meta.env.DEV || import.meta.env.VITE_LOCAL_OUTLINE!=='1'
      || typeof window==='undefined' || window.location.origin!=='http://127.0.0.1:18181') return
  const values=new URLSearchParams(window.location.search).getAll('localPack')
  if(values.length!==1)return
  const pack=values[0]
  if(/^VOCAB-EN-LAB-COURSE-(?:ADVANCED|PILOT|FREQUENT-02|UPPER-03)$/.test(pack))return pack
  if(section==='items') return /^VOCAB-EN-LAB-(?:WORKBOOK-[ABC][12]-[0-9]{2}|EXCHANGE-[A-F0-9]{12})$/.test(pack)?pack:undefined
  return /^VOCAB-EN-LAB-(?:(?:ESSENTIALS|[ABC][12])-[0-9]{2}|USAGE-(?:A1|A2-PART[12]|B1))$/.test(pack)?pack:undefined
}
