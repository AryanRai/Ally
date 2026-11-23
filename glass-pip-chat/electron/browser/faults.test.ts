import {expect,it} from 'vitest';
import {browserFault} from './faults';
it('does not mistake another extension frame and turn-it-off guidance for another chat owner',()=>{
 const fault=browserFault("Another Chrome extension has a frame on this page (often a password manager's fill-in on a sign-in form), and Chrome won't let Ally in while it's there. Tell the user which page, and ask them to close that extension's pop-up there or turn it off for this site.",true);
 expect(fault).toMatchObject({code:'BROWSER_EXTENSION_FRAME_BLOCKED',chromeConnected:true,retryActionAutomatically:false});
 expect(fault.recovery).toContain('Ask the user');
 expect(fault.recovery).toContain('Do not change extension permissions');
 expect(browserFault('Another chat owns this tab',true).code).toBe('BROWSER_BUSY_OR_OWNED');
});
it('keeps a stopped debugger turn distinct from the Chrome transport and never authorizes recovery bypass',()=>{
 const fault=browserFault('Browser access stopped for this turn: Chrome detached the debugger (target_closed), three times',true);
 expect(fault).toMatchObject({code:'BROWSER_TURN_STOPPED',chromeConnected:true,retryActionAutomatically:false});
 expect(fault.recovery).toContain('Do not reconnect');
 expect(browserFault('Stale or unknown reference. Take a new snapshot.',true)).toMatchObject({code:'STALE_PAGE_REFERENCE',chromeConnected:true,retryActionAutomatically:false});
 expect(browserFault('Chrome transport disconnected. Outcome may be unknown',false)).toMatchObject({code:'BROWSER_TRANSPORT_OR_TIMEOUT',chromeConnected:false,retryActionAutomatically:false});
});
