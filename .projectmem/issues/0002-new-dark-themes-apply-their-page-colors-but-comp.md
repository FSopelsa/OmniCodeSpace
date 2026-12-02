# #0002 New dark themes apply their page colors but compute Day chart colors. The later :root chart defaults have the same specificity as the theme selectors and override the new chart tokens.

- 2026-12-01T18:02:35Z `issue`: New dark themes apply their page colors but compute Day chart colors. The later :root chart defaults have the same specificity as the theme selectors and override the new chart tokens. [src/index.css:183]
- 2026-12-01T18:03:26Z `attempt`: Moved the default chart tokens ahead of the theme selectors so the dark overrides cascade. The browser check resolved the intended chart color and restored the selected theme after reload for all four additions. [src/index.css:26] (worked)
- 2026-12-01T18:03:27Z `fix`: Place Day chart defaults before theme overrides. Chrome browser checks passed for all four new themes and confirmed the existing themes kept their sheet and chart colors. [src/index.css:26]
