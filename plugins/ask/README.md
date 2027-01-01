# @usepico/ask

Lets the model ask you to decide something, on a card in place of the message field.

![The card with one question and two options](docs/card.png)

Pick Postgres and press Send, and your answer is your next message:

```
Which database should the billing service use?
→ Postgres: The other services already run on it.
```

## How it behaves

- Asking ends the run. Your answer starts a new one, even hours later.
- × closes the card and brings the message field back. A message you send then closes the questions.
- Newer questions replace the ones still open.
- The sessions list shows the first question as what the session is waiting for.
- Child sessions cannot ask.

## Watch out

- A run that asks ends as `WaitingForUser`. Code that reacts to a run's end must not read that as "the work is done".
- ask is off while [`conversation-ui`](../conversation-ui/README.md) or [`composer-ui`](../composer-ui/README.md) is off, since nobody could see the card.
