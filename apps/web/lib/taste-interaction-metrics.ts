import * as z from './schema.ts';
import {id} from './taste-rsi-contract.ts';

const artifact = {artifactId:id};
const eventSchema = z.discriminatedUnion('action', [
  z.strictObject({action:z.literal('human_turn')}),
  z.strictObject({action:z.literal('shown'), ...artifact}),
  z.strictObject({action:z.literal('accept'), ...artifact}),
  z.strictObject({action:z.literal('reject'), ...artifact}),
  z.strictObject({action:z.literal('regenerate'), ...artifact}),
  z.strictObject({action:z.literal('edit'), ...artifact, changedFields:z.array(id)}),
]);
const taskSchema = z.strictObject({taskId:id, mature:z.boolean(),
  events:z.array(eventSchema).check(z.minLength(1))});
export type TasteInteractionLog = z.infer<typeof taskSchema>;

const rate = (numerator:number, denominator:number) => ({
  numerator, denominator, rate:denominator ? numerator / denominator : null,
});
const quantile = (ascending:number[], p:number) =>
  ascending.length ? ascending[Math.ceil(ascending.length * p) - 1] : null;

export function measureTasteInteractions(logs:TasteInteractionLog[]) {
  const tasks = z.array(taskSchema).parse(logs);
  if (new Set(tasks.map(item => item.taskId)).size !== tasks.length) throw new Error('Duplicate interaction task');
  let withArt = 0, firstPass = 0, edited = 0, regenerated = 0, corrections = 0;
  let shown = 0, accepted = 0, rejected = 0;
  const turnsToAccept:number[] = [];
  const mature = tasks.filter(task => task.mature);
  for (const {events} of mature) {
    if (events[0].action !== 'human_turn') throw new Error('Missing intentional request');
    let firstShown:string | undefined;
    let turns = 0, acceptedTask = false, taskEdited = false, taskRegenerated = false;
    const outcomes = new Map<string, 'accept' | 'reject' | null>();
    for (const event of events) {
      if (event.action === 'human_turn') {
        turns++;
      } else if (event.action === 'shown') {
        firstShown ??= event.artifactId;
        if (!outcomes.has(event.artifactId)) outcomes.set(event.artifactId, null);
      } else {
        if (!outcomes.has(event.artifactId)) throw new Error('Feedback for unshown artifact');
        if (event.action === 'edit' && event.changedFields.length) {
          taskEdited = true;
          corrections += new Set(event.changedFields).size;
        } else if (event.action === 'regenerate') {
          taskRegenerated = true;
        } else if (event.action === 'accept' || event.action === 'reject') {
          outcomes.set(event.artifactId, event.action);
          if (event.action === 'accept' && !acceptedTask) {
            acceptedTask = true;
            turnsToAccept.push(turns);
            if (event.artifactId === firstShown && !taskEdited && !taskRegenerated) firstPass++;
          }
        }
      }
    }
    if (firstShown !== undefined) withArt++;
    if (taskEdited) edited++;
    if (taskRegenerated) regenerated++;
    for (const outcome of outcomes.values()) {
      shown++;
      if (outcome === 'accept') accepted++;
      if (outcome === 'reject') rejected++;
    }
  }
  turnsToAccept.sort((a, b) => a - b);
  return {
    totalTasks:tasks.length, matureTasks:mature.length, tasksWithShownArt:withArt,
    taskSuccess:rate(turnsToAccept.length, mature.length),
    firstPassAcceptance:rate(firstPass, withArt), firstPassAcceptanceAll:rate(firstPass, mature.length),
    generationAcceptance:rate(accepted, shown), generationRejection:rate(rejected, shown),
    generationsWithoutDecision:shown - accepted - rejected,
    editRate:rate(edited, withArt), regenerationRate:rate(regenerated, withArt),
    meanChangedFieldsPerEditedTask:edited ? corrections / edited : null,
    turnsToAcceptedArt:{accepted:turnsToAccept.length, censored:mature.length - turnsToAccept.length,
      median:quantile(turnsToAccept, 0.5), p90:quantile(turnsToAccept, 0.9)},
  };
}
