// L43-01. Only these optional response data are allowed above the pinned
// catalog snapshot. No operations, inputs, permissions or events are added.
import { isDeepStrictEqual } from 'node:util';

export const GROWTH_TASKS_SHA256 = '6a5819623d425f6da684bb1fcd19e9691726247dc358f364550b909c1b7c0d42';
const ref = name => ({ $ref: '#/components/schemas/' + name });
const list = name => ({ type:'array', minItems:3, maxItems:3, items:ref(name) });
const record = properties => ({ type:'object', additionalProperties:false, required:Object.keys(properties), properties });
const additions = {
  LocalGrowthDailyTask: record({ gameCode:ref('LocalGameCode'), completed:{ type:'boolean' } }),
  LocalGrowthMilestone: record({
    code:{ type:'string', enum:['FIRST','ALL_FOUR','THREE_DAYS'] },
    progress:{ type:'integer', minimum:0, maximum:4 },
    target:{ type:'integer', enum:[1,3,4] }, earned:{ type:'boolean' },
  }),
  LocalGrowthMissions: record({
    studyDay:{ type:'string', format:'date' },
    policy:{ type:'string', enum:['LOCAL_GAME_TASKS_V1'] },
    daily:list('LocalGrowthDailyTask'), weeklyTarget:{ type:'integer', enum:[3] },
    achievements:list('LocalGrowthMilestone'),
  }),
};
export function beforeGrowthTasks(current) {
  const prior=structuredClone(current);
  const schemas=prior?.components?.schemas;
  const view=schemas?.LocalGrowthView;
  if (!isDeepStrictEqual(view?.properties?.missions,ref('LocalGrowthMissions')) ||
      !Array.isArray(view.required) || view.required.includes('missions')) return;
  for(const [key,value] of Object.entries(additions)) {
    if(!isDeepStrictEqual(schemas[key],value))return;
    delete schemas[key];
  }
  delete view.properties.missions;
  return prior;
}
export function applyGrowthTasks(doc) {
  const schemas=doc?.components?.schemas;
  const properties=schemas?.LocalGrowthView?.properties;
  if(!properties || Object.hasOwn(properties,'missions') ||
     Object.keys(additions).some(key=>Object.hasOwn(schemas,key)))return false;
  Object.assign(schemas,structuredClone(additions));
  properties.missions=ref('LocalGrowthMissions');
  return true;
}
