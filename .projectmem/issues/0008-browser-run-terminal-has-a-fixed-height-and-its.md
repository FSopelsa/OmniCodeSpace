# #0008 Browser run terminal has a fixed height and its output is hard to scroll.

- 2026-12-09T22:22:42Z `issue`: Browser run terminal has a fixed height and its output is hard to scroll. [src/Terminal.tsx]
- 2026-12-09T22:27:12Z `attempt`: Add terminal height control and explicit page scrolling. Stop run log from moving interactive run panel. [src/Terminal.tsx] (worked)
- 2026-12-09T22:27:15Z `fix`: Height changes reach the live resize endpoint and page buttons scroll xterm history in the simulated layout check. [src/Terminal.tsx]
