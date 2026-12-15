package dev.ally.phone.call

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import dev.ally.device.AllyAssistantService

/**
 * The call notification / status-bar call chip. SystemUI only follows activity intents from the chip, so this
 * invisible activity reopens the floating Chief overlay on the running call, or the full call screen if
 * Ally isn't the assistant.
 */
class CallReturnActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
        overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        if (!AllyCall.active() || !AllyAssistantService.showChief())
            startActivity(Intent(this, AllyCallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }
}
