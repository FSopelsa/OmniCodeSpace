# #0034 fel/ai-chat routes /./chat as /chat but omits Cache-Control: no-store because the header check uses the raw URL.

- 2026-12-30T15:32:48Z `issue`: fel/ai-chat routes /./chat as /chat but omits Cache-Control: no-store because the header check uses the raw URL. [server/api.ts:451]
