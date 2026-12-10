# #0020 Data charts: Vega legend titles draw in #000, unreadable on dark themes (heatmap's Agent-minutes legend)

- 2026-12-10T22:53:01Z `issue`: Data charts: Vega legend titles draw in #000, unreadable on dark themes (heatmap's Agent-minutes legend) [src/Chart.tsx:19]
- 2026-12-10T23:02:49Z `fix`: Chart theme sets legend titleColor ink-2 (600, 12px); browser check shows the heatmap and builder legend titles drawn in #adb6cf, not #000 [src/Chart.tsx:19]
