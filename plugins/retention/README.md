# @usepico/retention

Deletes old automation executions, and the scratch directories of sessions that have been archived for some days. It runs on a schedule you switch on, or when you start it by hand.

A session archived 4 days ago has a scratch directory. Both schedules are off. Starting the scratch cleanup by hand deletes it:

```
pico/retention/executions  crons: ["0 4 * * *"]  cronsOn: false
pico/retention/scratch  crons: ["0 4 * * *"]  cronsOn: false
scratch directories: ["01KDVDNA006WS0A7AS7VS1T4TR"]
start pico/retention/scratch { days: 3 } → {"status":"succeeded","result":{"deleted":1}}
scratch directories: []
```

## How it behaves

- Settings choose when each cleanup runs and how many days it keeps: `executionsCron` and `scratchCron`, `executionsDays` (90) and `scratchDays` (3).
- The session and its messages stay. Only the scratch directory goes.
- It only calls the deleting actions, `pico/automation/prune` and `pico/scratch/prune`. Another plugin whose data should age out registers its own automation with `cronsOn: false` and deletes its own data.

## Watch out

- A cron and its days count only while the schedule is switched on, on the automation's page in [automation-ui](../automation-ui/README.md). Changing a setting alone schedules nothing.
