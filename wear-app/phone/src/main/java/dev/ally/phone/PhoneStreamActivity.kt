package dev.ally.phone
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.view.WindowManager
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import dev.ally.device.DeviceLink

class PhoneStreamActivity:ComponentActivity(){
 private var approved=false
 private val capture=registerForActivityResult(ActivityResultContracts.StartActivityForResult()){result->
  if(result.resultCode==Activity.RESULT_OK&&result.data!=null&&DeviceLink.status.value=="Connected"&&PhoneStream.lease.consume()){
   approved=true
   runCatching{startForegroundService(Intent(this,PhoneStreamService::class.java).putExtra("resultCode",result.resultCode).putExtra("data",result.data)
       .putExtra("id",PhoneStream.lease.id).putExtra("token",PhoneStream.lease.token))}.onFailure{PhoneStream.stop(this)}
   moveTaskToBack(true);finish()
  }else{PhoneStream.stop(this);finish()}
 }
 override fun onCreate(savedInstanceState:Bundle?){
  super.onCreate(savedInstanceState);window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
  if(!PhoneStream.lease.valid()){Toast.makeText(this,"Request the local phone viewer from your PC chat first.",Toast.LENGTH_LONG).show();finish();return}
  val box=dev.ally.device.PageKit.page(this,"Phone viewer")
  box.addView(dev.ally.device.PageKit.heading(this,"Show this phone on your PC?"))
  box.addView(dev.ally.device.PageKit.body(this,"A read-only local preview for up to 15 minutes. No audio, input, clipboard or recording, and frames never reach your agent. Android asks which screen or app to share; secure content may stay black. Stop any time from the notification, Android's sharing indicator or the PC viewer."))
  box.addView(dev.ally.device.PageKit.gap(this,12))
  lateinit var review:Button
  review=dev.ally.device.PageKit.button(this,"Review Android screen sharing",primary=true){review.isEnabled=false;capture.launch(getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent())}
  box.addView(review)
  box.addView(dev.ally.device.PageKit.button(this,"Decline"){PhoneStream.stop(this);finish()})
 }
 override fun onDestroy(){if(isFinishing&&!approved)PhoneStream.stop(this);super.onDestroy()}
}
