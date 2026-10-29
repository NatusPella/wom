// Tests for input.ts. Run with: node engine/input_test.ts
import { InputState } from './input.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

{
  // isDown: single key per action
  const input = new InputState({ forward: ['w'] });
  check(!input.isDown('forward'), 'actie is niet down zonder toets');
  input.setKey('w', true);
  check(input.isDown('forward'), 'isDown waar na keydown');
  input.setKey('w', false);
  check(!input.isDown('forward'), 'isDown onwaar na keyup');
}

{
  // isDown: multiple keys per action acts as OR
  const input = new InputState({ forward: ['w', 'ArrowUp'] });
  input.setKey('ArrowUp', true);
  check(input.isDown('forward'), 'tweede toets van de actie is genoeg');
  input.setKey('ArrowUp', false);
  check(!input.isDown('forward'), 'actie valt weg als die toets loslaat');
  input.setKey('w', true);
  check(input.isDown('forward'), 'eerste toets werkt ook');
}

{
  // wasPressed: only on the frame the key went down
  const input = new InputState({ jump: ['Space'] });
  check(!input.wasPressed('jump'), 'geen rand zonder keydown');
  input.setKey('Space', true);
  check(input.wasPressed('jump'), 'rand op de frame van indrukken');
  check(input.wasPressed('jump'), 'rand blijft binnen dezelfde frame');
  input.endFrame();
  check(!input.wasPressed('jump'), 'rand is weg na endFrame');
  check(input.isDown('jump'), 'isDown blijft waar zolang de toets vast is');
  input.setKey('Space', true); // key repeat must not create a new edge
  check(!input.wasPressed('jump'), 'key repeat geeft geen nieuwe rand');
}

{
  // a release and re-press inside one frame gives a fresh edge
  const input = new InputState({ fire: ['f'] });
  input.setKey('f', true);
  input.endFrame();
  input.setKey('f', false);
  input.setKey('f', true);
  check(input.wasPressed('fire'), 'opnieuw indrukken binnen één frame is een rand');
}

{
  // endFrame does not clear held keys, only edges
  const input = new InputState({ left: ['a', 'ArrowLeft'] });
  input.setKey('a', true);
  input.endFrame();
  check(input.isDown('left') && !input.wasPressed('left'), 'endFrame wist rand maar niet de hold');
}

{
  // bind: rebinding an action to other keys
  const input = new InputState({ forward: ['w'] });
  input.setKey('ArrowUp', true);
  check(!input.isDown('forward'), 'nieuwe toets telt nog niet vóór bind');
  input.bind('forward', ['ArrowUp']);
  check(input.isDown('forward'), 'na bind telt de nieuwe toets');
  input.setKey('ArrowUp', false);
  input.setKey('w', true);
  check(!input.isDown('forward'), 'oude toets telt niet meer na bind');
  input.bind('forward', []);
  check(!input.isDown('forward'), 'binden aan een lege lijst ontkoppelt de actie');
}

{
  // bind also applies to wasPressed edges
  const input = new InputState();
  input.setKey('k', true);
  check(!input.wasPressed('action'), 'onbekende actie heeft geen rand');
  input.bind('action', ['k']);
  check(input.wasPressed('action'), 'een al ingedrukte toets geeft een rand na bind');
  input.endFrame();
  check(!input.wasPressed('action'), 'rand verdwijnt na endFrame ook bij herbinden');
}

{
  // constructor copies its input, so outside mutation does not leak in
  const keys = ['q'];
  const input = new InputState({ quit: keys });
  keys.push('Escape');
  input.setKey('Escape', true);
  check(!input.isDown('quit'), 'constructor kopieert de toetsenlijst');
}

{
  // unknown action is never down or pressed, and asserts nothing
  const input = new InputState({});
  input.setKey('z', true);
  check(!input.isDown('missing') && !input.wasPressed('missing'), 'onbekende actie is nooit down of pressed');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
