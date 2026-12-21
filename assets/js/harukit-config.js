/* harukit.kr — Supabase 실시간 동기화 공개 설정 (2026-12-22)
 *
 *  · 프로젝트: harukit (dodoneworld / Free) · Northeast Asia (Seoul) · ap-northeast-2
 *  · 여기 들어가는 키는 anon(공개, publishable) 키뿐입니다.
 *    service_role(secret) 키는 절대 브라우저·파일·저장소에 넣지 않습니다.
 *      → 볼트 named secret `HARUKIT_SUPABASE_SERVICE_KEY` 전용
 */
window.HARUKIT_SYNC_CONFIG = {
  url: 'https://gbqqwpkyvnfcyouymwmc.supabase.co',
  anonKey: 'sb_publishable_cTrh8Xvyd0cITkUA4DtNkA_Gl5lehbX',
  realtime: true,
  widget: true,
  position: 'bottom',
  pollMs: 12000,
  debounceMs: 450,
  label: '내 하루킷'
};
