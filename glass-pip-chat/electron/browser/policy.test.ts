// @vitest-environment node
import { expect, it } from 'vitest';
import { callerKey, operationArgs, taskKey, webURL } from './policy';
it('bounds read-only focused observations and waits without accepting executable fields', () => {
 expect(operationArgs({operation:'snapshot',tabId:'12',query:'WhatsApp',interactive:true,script:'bad'})).toEqual({operation:'snapshot',tabId:'12',query:'WhatsApp',interactive:true});
 expect(operationArgs({operation:'extract',tabId:'12'})).toEqual({operation:'extract',tabId:'12'});
 expect(operationArgs({operation:'wait_for',tabId:'12',text:'Saved',gone:true,timeout:3})).toEqual({operation:'wait_for',tabId:'12',text:'Saved',gone:true,timeout:3});
 for(const timeout of [0,16,NaN,Infinity,'5']) expect(()=>operationArgs({operation:'wait_for',tabId:'12',text:'Saved',timeout})).toThrow();
 expect(()=>operationArgs({operation:'snapshot',tabId:'12',query:'x'.repeat(501)})).toThrow();
 expect(()=>operationArgs({operation:'snapshot',tabId:'12',interactive:'yes'})).toThrow();
});
it('rejects local files, scripts, credentials and unsupported operations', () => {
  for (const url of ['file:///C:/test.pdf','javascript:alert(1)','https://user:password@example.com','data:text/html,hello']) expect(() => webURL(url)).toThrow();
  for (const operation of ['javascript','evaluate','download','click_at']) expect(() => operationArgs({ operation })).toThrow();
  expect(webURL('https://example.com')).toBe('https://example.com/');
});
it('binds chat identity and forwards only validated operation fields', () => {
  expect(() => callerKey('codex:a','codex:b')).toThrow();
  expect(() => callerKey(undefined,'anonymous')).toThrow();
  expect(callerKey('codex:a',undefined)).toBe('codex:a');
  expect(taskKey('codex:a')).not.toBe(taskKey('codex:b'));
  expect(operationArgs({operation:'fill',tabId:'12',ref:'e0',text:'test',javascript:'bad',owner:'another'})).toEqual({operation:'fill',tabId:'12',ref:'e0',text:'test'});
  expect(() => operationArgs({operation:'press',tabId:'12',key:'Ctrl+L'})).toThrow();
  expect(() => operationArgs({operation:'click',tabId:'12',ref:'bad]selector'})).toThrow();
});

it('accepts Antigravity UUIDs and Grok identities without letting a caller impersonate another chat',()=>{
  const id='antigravity:09bd1b0b-3a28-409e-bf73-e0352a3eac43';
  expect(callerKey(undefined,id)).toBe(id);
  expect(callerKey('grok:worker-1',undefined)).toBe('grok:worker-1');
  expect(()=>callerKey('codex:foo',id)).toThrow();
  expect(()=>callerKey(undefined,'antigravity:missing')).toThrow();
});
