const PERSON = "(?:user|human|person|reviewer|operator|stakeholder|customer|client|owner)";

const ATTRIBUTIVE = new RegExp(
  `\\b${PERSON}(?:['’]s)?\\s+(?:(?:explicit|final|manual|written|formal)\\s+)?(?:approv(?:al|ed|es?)|sign(?:s|ed)?[- ]?off)\\b`,
  "i",
);

const BY_PERSON = new RegExp(
  `\\b(?:approv(?:ed|al)|sign(?:ed)?[- ]?off)\\b[^.;\\n]{0,40}?\\b(?:by|from)\\s+(?:the\\s+|a\\s+|an\\s+)?${PERSON}\\b`,
  "i",
);

/** An acceptance criterion a person, not an agent, has to meet: approval, sign-off or a verdict. */
export function asksForPersonApproval(text: string): boolean {
  return ATTRIBUTIVE.test(text) || BY_PERSON.test(text);
}
