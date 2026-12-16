# Logging numbers on a phone: SetTable, TimerBar, DurationInput, MobileActionBar

Four components for a screen used one-handed, like a session being logged as it happens. Each works alone; your app owns the data.

```tsx
<main>
  <SetTable
    label="Bench press sets"
    sets={sets}
    columns={columns}
    createSet={createSet}
    onSetsChange={onSetsChange}
    text={tableText}
  />
  <MobileActionBar label="Session">
    <TimerBar timer={timer} durationMs={90_000} onTimerChange={onTimerChange} label="Rest" text={timerText} />
    <Button onClick={finish}>Finish session</Button>
  </MobileActionBar>
</main>
```

Copy is required `text`, in the page's language; nothing has default words.

## SetTable

- `sets: { id, kind?, values: Record<columnId, number | null>, done, previous? }[]`, `columns: { id, label, unit?, min?, max?, step?, optional?, inputMode?, format? }[]`. `kinds` maps a set's `kind` to a label.
- `onSetsChange(next, { reason, id, cancel })` always gets the full new list. `reason`: `edit`, `done`, `add`, `remove`, `undo`, `repeat`. Set it as it comes; don't merge it with an older list.
- Typed numbers are drafts the table keeps. They go out as `edit` when focus leaves the cell, on Enter, when the page hides and on unmount; done, add, remove, undo and repeat take the draft along in one change. So save in `onSetsChange`, never on blur.
- Keep the sets above anything that unmounts the table: an unmount with a draft calls `onSetsChange` once more.
- A change of yours while someone types keeps their draft; in the same cell the draft wins once committed.
- `optional` columns may be empty in a done set. `step` is for − and +; typed values don't snap to it. `min` and `max` bound both.
- Undo after a removal is inline and lasts until the table's next change. It puts back only that row.

## Typed numbers: decimal separators

`NumberInput` and `SetTable` read typed and pasted numbers with `readNumberText(text, locale, format?)` from `@/lib/number-text`. A phone's keypad types the locale's decimal separator; a hardware keyboard, a paste or another region's habits type the other.

1. Text valid in the locale reads as the locale reads it: its decimal separator, and its group separator (any space where it groups with spaces, any apostrophe where it groups with one) between groups of its sizes, the first not starting with 0. `1.234` is 1234 in es-ES and `1,234` is 1.234.
2. Otherwise the other of `.` and `,` is the decimal separator if exactly one number comes out of the readings where it is: alone, with the locale's group separator, or with the locale's decimal separator grouping. Where the locale doesn't group with it, it's also tried as a group separator. `6.2` is 6.2 in es-ES, `6,2` is 6.2 in en-US and `1,5` is 1.5 in de-CH; `1,234.5` is 1234.5 in es-ES.
3. Readings that give different numbers make the text ambiguous: `1.234` in fr-FR (1234 grouped with a dot, or 1.234), `1,234` in de-CH. Separators no reading allows make it invalid: `12.34.5`.

Ambiguous text, and invalid text a looser parser would still read a number from, is never turned into a number: it stays as typed with `aria-invalid`, a custom validity message (so a form won't submit), the Field's error and an assertive announcement, and no value is committed. Typing again clears it. Text that isn't a number at all goes back to the value, as before. `NumberInput unreadableMessage={(example) => …}` and `SetTable text.unreadable(cell, example)` give the message in the page's language; `example` is 1234.5 in the field's format. Currency, percent and unit formats, negative numbers, `min`, `max` and the step apply as before, and an agent's `setValue` takes a number.

## TimerBar

- `timer` is `{ status: "running", endsAt }`, `{ status: "paused", remainingMs }` or `null`. `startTimer(ms)`, `adjustTimer`, `pauseTimer`, `resumeTimer` and `timerRemaining` in `@/lib/countdown-timer` are pure.
- `onTimerChange(next, { reason, late })`; `next` is `null` for `skip` and `finish`. Set your timer to it. A running timer you persist and don't clear finishes again, `late`, after a reload.
- `finish` fires once per `endsAt` and `id`. Give each of several timers an `id`.
- Nothing runs while the phone is locked or the page is in the background: no sound, vibration, notification or wake lock. `finish` comes when the page shows again, with `late: true`. For an alert on a locked phone use a push notification from your server.

## DurationInput

- `value` is whole seconds or `null`. Digits alone fill from the right (`6230` is 1:02:30, `90` is 1:30); `bareNumber="minutes"` or `"seconds"` reads a bare number as that. `units="ms"` has no hours.
- Text that isn't a duration stays as typed, invalid, with `null`. Values outside `min` and `max` are kept and flagged. `text.invalid`, `text.tooShort(min)` and `text.tooLong(max)` are the messages.
- In a `FormField`, the form's value is the seconds, or the typed text when it isn't a duration, so `z.number().int().nullable()` refuses it.
- Agents: `setValue(90)` in seconds, `setText("1:30")` for text.

## MobileActionBar

- Last in the page: it keeps its own height free there. Fixed on narrow screens, a plain block above them, fixed everywhere with `always`.
- Sits above the software keyboard, the home indicator (`viewport-fit=cover`) and a `MobileNav`. `whileTyping="hide"` takes it out of the way instead.
- When a server renders it with a `MobileNav` outside `Shell`, set `[--mobile-nav-inset:var(--mobile-nav-offset)]` on an ancestor so the first paint is right.
- A field with controls under it can add `scroll-mb-*`: the bar scrolls that much more into view.
- Give its buttons 44px on touch: `pointer-coarse:h-(--control-height-touch)`.

`NumberInput` rounds to its `step` when the field is left, and the step is 1 when not given: 12.34 becomes 12. `snap={false}` keeps the number as it was typed, pasted or set by an agent, for amounts, weights and measures; `step` then only says how far the arrows and buttons move, and `min` and `max` still apply. The App SDK's forms, lines and filters already do it.

`NumberInputUnit` inside a `NumberInputGroup` shows a unit (kg, km) after the number and describes the field with it.
