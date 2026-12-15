package dev.ally.phone

import android.app.role.RoleManager
import android.content.Intent
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Text
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.ally.device.AllyAssistantService

@Composable
internal fun PhoneAssistantSetting() {
    val context = LocalContext.current
    val roles = remember { context.getSystemService(RoleManager::class.java) }
    var held by remember { mutableStateOf(roles?.isRoleHeld(RoleManager.ROLE_ASSISTANT) == true) }
    var error by remember { mutableStateOf("") }
    val ready by AllyAssistantService.ready.collectAsStateWithLifecycle()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        held = roles?.isRoleHeld(RoleManager.ROLE_ASSISTANT) == true
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if(event == Lifecycle.Event.ON_RESUME) held = roles?.isRoleHeld(RoleManager.ROLE_ASSISTANT) == true }
        lifecycle.addObserver(observer); onDispose { lifecycle.removeObserver(observer) }
    }
    // Two plain rows inside the settings card: the assistant role and the power-button gesture.
    fun openAssistant() { error = ""
        try { launcher.launch(if (!held && roles?.isRoleAvailable(RoleManager.ROLE_ASSISTANT) == true) roles.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT) else Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)) }
        catch (_: Exception) { error = "Open Android Settings → Apps → Default apps → Digital assistant app → Ally." } }
    AssistantRow(if(held) "Default assistant" else "Use Ally as assistant",
        if(held && ready) "Ally is your Android assistant" else if(held) "Disconnected · choose None, then Ally again" else "Open Ally with the assistant gesture or button", if(held && ready) null else Warm) { openAssistant() }
    HorizontalDivider(color=Line,thickness=.5.dp,modifier=Modifier.padding(start=16.dp))
    AssistantRow("Power button", "Hold power to talk to Ally", null) {
        try { launcher.launch(Intent("android.settings.GESTURE_SETTINGS")) }
        catch (_: Exception) { error = "Open Android Settings → System → Gestures → Press and hold power button → Digital assistant." }
    }
    if(error.isNotBlank()) Text(error,color=Warm,fontSize=12.sp,modifier=Modifier.padding(horizontal=16.dp,vertical=8.dp))
}

@Composable
private fun AssistantRow(title: String, subtitle: String, tone: androidx.compose.ui.graphics.Color?, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 13.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Text(title, fontSize = 15.sp); Text(subtitle, color = tone ?: Muted, fontSize = 12.sp) }
        Glyph("chevron", Modifier.size(14.dp), Muted)
    }
}
