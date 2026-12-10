# #0010 Header shows garbled 'Â·' and 'â€”' (mis-encoded · and —) in Plan left, Agents count and Needs you button

- 2026-12-10T01:28:44Z `issue`: Header shows garbled 'Â·' and 'â€”' (mis-encoded · and —) in Plan left, Agents count and Needs you button [src/App.tsx:355]
- 2026-12-10T01:43:13Z `fix`: Replaced mis-encoded 'Â·' and 'â€”' with · and — in App.tsx (Plan left, Agents count, Needs you). Grep of src/server/test finds none; header screenshot clean.
