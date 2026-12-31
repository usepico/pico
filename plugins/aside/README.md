# @usepico/aside

Lets a plugin ask the session's model a side question about the conversation, in a thread beside it that leaves the conversation as it is, and send what a thread settled back to the session as a notice.

```
ask    session: …, question: "What is a spooler?"
→ {"_tag":"Answered","thread":"…","answer":"The program that queues print jobs."}

share  session: …, thread: …, note: "the spooler"
→ {"_tag":"Shared","text":"A spooler queues print jobs; restart it if the printer stays offline.","input":{"_tag":"Sent","seq":9}}

The session's entries after the first run:
 5 run-end     Done
 6 completion  purpose aside
 7 aside       Asked "What is a spooler?"
 8 completion  purpose aside
 9 input       notice from pico/aside
10 run-start
11 aside       Shared "A spooler queues print jobs; restart it if the printer stays offline."
```

## How it behaves

- A thread is the questions and answers that follow one `ask`. Pass its id to `ask` to continue it.
- The model sees the conversation as the session would send it now, plus the thread's newest 20 exchanges. Its tool calls do not run.
- An `ask` or `share` that succeeds writes an `aside` entry to the session, described in `src/entry.ts`.
- `share` has the model write a message from the thread. The session reads it as a notice and may start a run.

## Watch out

- No window shows asides yet, and no plugin calls `ask` or `share`, so a person cannot open a thread today.
- The session's run does not wait for an aside, and an aside does not wait for the run.
- Deleting the session stops its asides.
