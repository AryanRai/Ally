package dev.ally.phone

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import dev.ally.device.DeviceLink

/** Explicit opt-ins and native Android permission decisions; never grants permissions itself. */
class PhysicalTapSettingsActivity : ComponentActivity() {
    companion object { var visible = false; private set }
    override fun onResume() { super.onResume(); visible = true }
    override fun onPause() { visible = false; super.onPause() }
    private var permissionNote by mutableStateOf("")
    private val permission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        permissionNote = if (required().all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) "Permissions ready. Tap Start to begin." else "Permission was not granted. Physical tap stays off; manual assistant review is available."
        if(required().all { checkSelfPermission(it)==PackageManager.PERMISSION_GRANTED }&&DeviceLink.prefs(this).getBoolean("hold.enabled",false))startHold()
    }
    private fun startHold(){
        when{
            Build.VERSION.SDK_INT<31->permissionNote="Hold-close requires Android 12 or newer."
            required().any{checkSelfPermission(it)!=PackageManager.PERMISSION_GRANTED}->permission.launch(required())
            DeviceLink.status.value!="Connected"->permissionNote="Connect to your paired PC first, then Resume handoff."
            AllyControlService.instance==null->permissionNote="Enable Ally control in Android Accessibility first."
            else->runCatching{startForegroundService(Intent(this,PhysicalTapService::class.java))}.onFailure{permissionNote=it.message?:"Cannot start handoff"}
        }
    }
    private fun required(): Array<String> = buildList {
        if (Build.VERSION.SDK_INT >= 31) { add(Manifest.permission.BLUETOOTH_SCAN); add(Manifest.permission.BLUETOOTH_CONNECT) }
        if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
    }.toTypedArray()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = DeviceLink.prefs(this)
        setContent {
            var enabled by remember { mutableStateOf(prefs.getBoolean("hold.enabled", false)) }
            var capture by remember { mutableStateOf(prefs.getBoolean("tap.capture", false)) }
            var control by remember { mutableStateOf(prefs.getBoolean("hold.control",true)) }
            var viewer by remember { mutableStateOf(prefs.getBoolean("hold.viewer",true)) }
            var nearCalibration by remember { mutableStateOf(if (prefs.contains("tap.rssi")) prefs.getInt("tap.rssi", -55) else null) }
            var calibrated by remember { mutableStateOf(prefs.getBoolean("hold.calibrated2",false)) }
            DisposableEffect(prefs) {
                val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
                    if (key == "tap.rssi") nearCalibration = prefs.getInt("tap.rssi", -55)
                    if (key == "hold.calibrated2") calibrated = prefs.getBoolean("hold.calibrated2",false)
                    if(key=="hold.enabled")enabled=prefs.getBoolean("hold.enabled",false)
                }
                prefs.registerOnSharedPreferenceChangeListener(listener)
                onDispose { prefs.unregisterOnSharedPreferenceChangeListener(listener) }
            }
            val active by PhysicalTapService.active.collectAsState()
            val status by PhysicalTapService.status.collectAsState()
            val gestureStatus by PhysicalTapService.gestureStatus.collectAsState()
            val diagnostic by PhysicalTapService.diagnostic.collectAsState()
            val link by DeviceLink.status.collectAsState()
            var accessibility by remember { mutableStateOf(AllyControlService.instance != null) }
            var nearby by remember { mutableStateOf(required().all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) }
            // Android settings change outside the app, so re-check while this page is open.
            LaunchedEffect(Unit) { while (true) { accessibility = AllyControlService.instance != null
                nearby = required().all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }; kotlinx.coroutines.delay(1000) } }
            val connected = link == "Connected"
            val ready = enabled && active && nearby && accessibility && connected && calibrated
            MaterialTheme(colorScheme = darkColorScheme()) {
                Column(Modifier.fillMaxSize().background(Ink).windowInsetsPadding(WindowInsets.safeDrawing).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.fillMaxWidth().height(56.dp)) {
                        Text("‹", color = White, fontSize = 30.sp, modifier = Modifier.align(Alignment.CenterStart).clickable { finish() }.padding(horizontal = 12.dp).semantics { contentDescription = "Back" })
                        Text("Hold-close handoff", color = White, fontSize = 17.sp, modifier = Modifier.align(Alignment.Center))
                    }
                    Text("Hold your unlocked phone beside your PC to pass what's on screen over. A card appears; nothing is sent until you swipe it up and choose Send.",
                        color = Muted, fontSize = 14.sp, lineHeight = 20.sp, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
                    // What's happening right now, in one line, before any controls.
                    Row(Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(18.dp)).background(Panel).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(10.dp).clip(CircleShape).background(if (ready) Color(0xFF6FE3A1) else if (enabled) Warm else Muted))
                        Column(Modifier.padding(start = 14.dp).weight(1f)) {
                            Text(when { ready -> "Ready"; !enabled -> "Off"; else -> "Not working yet" }, color = White, fontSize = 16.sp)
                            Text(when { ready -> gestureStatus; !enabled -> "Turn it on below"; !accessibility -> "Ally accessibility is off. Turn it on below."; else -> status }, color = Muted, fontSize = 13.sp, lineHeight = 18.sp)
                        }
                    }
                    SettingsGroup("Set up") {
                        CheckRow("Connected to your PC", connected, if (connected) "Paired" else link, null) {}
                        GroupDivider()
                        CheckRow("Nearby devices & notifications", nearby, "Bluetooth finds your PC", "Allow") { permission.launch(required()) }
                        GroupDivider()
                        CheckRow("Ally accessibility", accessibility, "Shows the hold card and screen review", "Turn on") { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                        GroupDivider()
                        CheckRow("Calibrated", calibrated, if (calibrated) "Near ${nearCalibration ?: "—"} dBm" else "Measure far, then near, below", null) {}
                    }
                    SettingsGroup(null) {
                        ToggleRow("Hold-close", "On until you switch it off", enabled) { enabled = it; prefs.edit().putBoolean("hold.enabled", it).apply(); if (it) startHold() else stopService(Intent(this@PhysicalTapSettingsActivity, PhysicalTapService::class.java)) }
                        GroupDivider()
                        ToggleRow("Include a screenshot", "One local screenshot, shown to you before sending", capture) { capture = it; prefs.edit().putBoolean("tap.capture", it).apply(); if (!it) stopService(Intent(this@PhysicalTapSettingsActivity, PhysicalTapService::class.java)) }
                    }
                    if (enabled && !active) Button({ startHold() }, Modifier.fillMaxWidth().padding(top = 6.dp), colors = ButtonDefaults.buttonColors(containerColor = White, contentColor = Ink)) { Text("Resume handoff") }
                    if (permissionNote.isNotBlank()) Text(permissionNote, color = Warm, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 8.dp))
                    SettingsGroup("After a handoff") {
                        ToggleRow("Ask for phone control", "A 15-minute grant you approve separately", control) { control = it; prefs.edit().putBoolean("hold.control", it).apply() }
                        GroupDivider()
                        ToggleRow("Ask to mirror the screen", "Needs ADB and scrcpy on your PC", viewer) { viewer = it; prefs.edit().putBoolean("hold.viewer", it).apply() }
                    }
                    SettingsGroup("Calibration") {
                        if (active) {
                            SettingRow("phone", "1. Where you normally sit", "15 readings · keep still") { startService(Intent(this@PhysicalTapSettingsActivity, PhysicalTapService::class.java).setAction(PhysicalTapService.CALIBRATE_FAR)) }
                            GroupDivider()
                            SettingRow("laptop", "2. Right beside your PC", "15 readings · same grip") { startService(Intent(this@PhysicalTapSettingsActivity, PhysicalTapService::class.java).setAction(PhysicalTapService.CALIBRATE_NEAR)) }
                        } else Text("Turn on hold-close to calibrate. Bluetooth estimates nearness; it can't detect touch.", color = Muted, fontSize = 13.sp, lineHeight = 18.sp, modifier = Modifier.padding(16.dp))
                    }
                    SettingsGroup("More") {
                        SettingRow("play", "Continue a video on your PC", "Open the YouTube video you're watching, at the same time") { startActivity(Intent(this@PhysicalTapSettingsActivity, MediaHandoffActivity::class.java)) }
                        GroupDivider()
                        SettingRow("shield", "Audio proximity", "Experimental · confirm nearness with a short chirp") { startActivity(Intent(this@PhysicalTapSettingsActivity, AcousticSettingsActivity::class.java)) }
                    }
                    Text("Last hold: $gestureStatus", color = Muted, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 8.dp, vertical = 10.dp))
                }
            }
        }
    }
}

@androidx.compose.runtime.Composable
private fun CheckRow(title: String, ok: Boolean, subtitle: String, action: String?, onAction: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(22.dp).clip(CircleShape).background(if (ok) Color(0xFF6FE3A1).copy(alpha = .18f) else Warm.copy(alpha = .16f)), contentAlignment = Alignment.Center) {
            Text(if (ok) "✓" else "!", color = if (ok) Color(0xFF6FE3A1) else Warm, fontSize = 12.sp)
        }
        Column(Modifier.padding(start = 14.dp).weight(1f)) { Text(title, color = White, fontSize = 15.sp); Text(subtitle, color = Muted, fontSize = 12.sp) }
        if (!ok && action != null) Text(action, color = Ink, fontSize = 13.sp, modifier = Modifier.clip(RoundedCornerShape(50)).background(White).clickable(onClick = onAction).padding(horizontal = 14.dp, vertical = 7.dp))
    }
}
