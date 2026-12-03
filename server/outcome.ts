// The paragraph a fix or a check ends its task with, so the server can read how each finding went.
// It lives apart from cards.ts so the page can import it without Node's modules.
export const OUTCOME_ASK = 'End with one line per finding in review.md, using its number: `#2 fixed in <short sha>`, or `#3 not fixed: <one-line reason>`. Use "fixed in" only for a commit you made or checked.'
