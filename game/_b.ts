import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';
const sim = new TerrainSim({ seed: 2026, animals: 0, bushes: 14 });
sim.applyInput(1, encodeInput({buttons:0,yaw:0,pitch:0}));
sim.step(FIXED_DT);
const p = sim.playerAt(1)!;
console.log('player', p.x/100, p.z/100);
console.log('bushes', sim.bushStates.map(b=>[b.x/100,b.z/100,b.berries]));
// how many bushes have berries and are within REACH=220cm of any point on a walk?
let found=0;
for (let i=0;i<STEP_HZ*600;i++){
  const yaw = Math.round((i/STEP_HZ)*40)%6300;
  let b = Input.FORWARD;
  if (p.hunger>400) b |= Input.USE;
  sim.applyInput(1, encodeInput({buttons:b,yaw,pitch:0}));
  sim.step(FIXED_DT);
}
console.log('after 10min hunger', p.hunger, 'thirst', p.thirst, 'pos', p.x/100, p.z/100);
console.log('bush berries', sim.bushStates.map(b=>b.berries));
