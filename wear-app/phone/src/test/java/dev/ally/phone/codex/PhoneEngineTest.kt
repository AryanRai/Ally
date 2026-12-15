package dev.ally.phone.codex

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneEngineTest {
    @Test fun autoUsesPcWhileConnected() { assertFalse(PhoneEngine.runsOnPhone("auto", pcConnected = true, phoneReady = true)) }
    @Test fun autoFallsBackToPhoneWhenPcIsOffline() { assertTrue(PhoneEngine.runsOnPhone("auto", pcConnected = false, phoneReady = true)) }
    @Test fun phoneModeIgnoresPc() { assertTrue(PhoneEngine.runsOnPhone("phone", pcConnected = true, phoneReady = true)) }
    @Test fun pcModeNeverRunsHere() { assertFalse(PhoneEngine.runsOnPhone("pc", pcConnected = false, phoneReady = true)) }
    @Test fun signedOutPhoneNeverRuns() { assertFalse(PhoneEngine.runsOnPhone("phone", pcConnected = false, phoneReady = false)) }
}
