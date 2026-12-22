# Writing rules

The reader is a founder with ten minutes and an art director who will check every claim against the
picture next to it. Write for both.

## Shape of a finding

1. **Claim as the headline.** A full statement someone could dispute.
   - No: "Typography". "Colour analysis". "Competitor overview".
   - Yes: "Three of four direct rivals set headlines in the same neutral sans".
2. **Evidence beside it.** The screens, the quotes, the swatches. If the reader cannot see it in the
   visual, cut the claim or change the visual.
3. **So what for the brand** (`soWhat`, `forUs`, `takeaway`). One or two sentences that change a
   decision. "Be different" is not a so-what; "lead with clay red and leave green to the photographs"
   is.
4. **Limits** (`note`, `basis`). How it was measured and what is approximate: "Expert placement by
   first screens on 12.01.2026", "Three of eight brands checked", "Author not confirmed".

## Sentences

- Short. One idea each. Subject, verb, object.
- Concrete nouns and numbers: "six of eight", "a fifth off the heating bill", "half-inch line".
- Name the brand that does the thing. "Some players" is never true enough.
- Present tense. Active voice.
- Use the reader's words: what the founder calls the product, not the category's jargon.
- A section opener is one or two sentences. A block text is one to three. A profile field is one or two.
- Titles under 90 characters, no full stop.

## Do not write

- Filler and inflated words: leverage, seamless, robust, delve, unlock, elevate, holistic, landscape of,
  cutting-edge, game-changer, crucial, pivotal, "plays a key role", "a wide range of", "it is worth
  noting", "in today's world", "stands out". In Russian: является, данный, уникальный, инновационный,
  «в современном мире», «стоит отметить», «играет важную роль», «широкий спектр», «таким образом».
  `validate.ts` warns about these.
- "Not just X, but Y." Say Y.
- Triads for rhythm ("clear, bold and human"). List what is true, however many items that is.
- Hedges stacked on hedges ("may potentially suggest"). One hedge where you are unsure, and say why.
- Praise or blame of a competitor's product. We read their identity, not their service.
- Rhetorical questions as headlines, unless the question is the finding.
- Em-dash chains. One dash per sentence at most.
- Emojis, exclamation marks, ALL CAPS for emphasis.

## Quotes and names

- Hero headlines, slogans and counted words are verbatim, in their own language and their own
  capitals. Do not translate inside the quote; explain in the group text if needed.
- Brand names as the brand writes them.
- In a Russian text keep product names and the quoted headlines in the original; translate everything
  else. Terms that stay Latin on purpose go to `rules.allowLatin`.

## Russian

- «Ёлочки» for quotes, тире with spaces, no English calques where a Russian word exists («первый
  экран», not «хиро»).
- Числа и даты: 12.01.2026, «6 из 13».
- Без канцелярита: «делает», а не «осуществляет»; «мы проверим», а не «будет проведена проверка».
- Обращение к читателю не нужно. Пишем о брендах и о том, что из этого следует.

## The honest register

Research earns trust by saying what it does not know.

- Map positions: "our reading of the sites", with the date.
- Colours from a screenshot: "approximate".
- An author you could not verify: "not confirmed", with the source that mentions it.
- Something you looked for and did not find: "not found", listed under limits.
- A claim about what customers think, with no interviews: call it a hypothesis and put the question
  into the decisions section.

## Self-check before you render

Read every title in order without the body text. They should tell the whole argument. If two titles
could swap places with another research, rewrite them.
