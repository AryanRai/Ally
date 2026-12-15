package dev.ally.phone.call

import dev.ally.device.DeviceLink
import dev.ally.phone.notch.NotchItem
import dev.ally.phone.notch.PhoneNotch

/** Desktop → phone call messages: Join Call invitations and the notch's "On a call" state. */
internal object CallLink {
    fun install() {
        DeviceLink.callHandler = { context, msg ->
            when (msg.optString("type")) {
                "chief_call" -> if (!AllyCall.active()) AllyCallService.invite(context, msg.optString("id"), msg.optString("title", "Ally"), msg.optString("text"))
                "call_state" -> {
                    val active = msg.optBoolean("active"); val device = msg.optString("device").ifBlank { null }
                    AllyCall.remoteState(active, device)
                    if (active) PhoneNotch.event(NotchItem("call:ally", "Call with Ally", if (device == "phone") "On this phone" else "On ${if (device == "watch") "your watch" else "your PC"}", kind = "call", priority = 5))
                    else PhoneNotch.remove("call:ally")
                }
            }
        }
    }
}
