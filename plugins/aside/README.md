# @usepico/aside

Lets you ask the model a side question about a conversation in a thread beside it, without changing the conversation, and send what a thread settled back to the session as a notice.

```
ask    question: "What is a spooler?"
-> {"_tag":"Answered","thread":"…","answer":"The program that queues print jobs."}

share  thread: …, note: "the spooler"
-> {"_tag":"Shared","text":"A spooler queues print jobs; restart it if the printer stays offline.","input":{"_tag":"Sent","seq":9}}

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
- Each `ask` and `share` is written to the session as an `aside` entry, described in `src/entry.ts`.
- `share` has the model write a message from the thread. The session reads it as a notice and may start a run.

## Watch out

- The session's run does not wait for an aside, and an aside does not wait for the run.
- Deleting the session stops its asides.
