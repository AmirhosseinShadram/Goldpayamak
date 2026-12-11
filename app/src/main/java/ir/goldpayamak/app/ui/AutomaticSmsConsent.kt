package ir.goldpayamak.app.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

@Composable
fun AutomaticSmsConsent(showWhenGranted: Boolean = false) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    fun permissionGranted() =
        ContextCompat.checkSelfPermission(context, Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED

    var allowed by remember(context) { mutableStateOf(permissionGranted()) }
    var requested by remember { mutableStateOf(false) }
    val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        allowed = granted
        requested = true
    }
    DisposableEffect(lifecycle, context) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) allowed = permissionGranted()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    if (allowed && !showWhenGranted) return

    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("ثبت خودکار پاسخ پیامکی", style = MaterialTheme.typography.titleSmall)
            Text(
                when {
                    allowed -> "فعال است. برنامه فقط پاسخ مربوط به شماره و کد پیگیری حواله را ثبت می‌کند."
                    requested -> "مجوز دریافت پیامک داده نشد. برای ثبت پاسخ حواله، این مجوز لازم است."
                    else -> "برای ثبت خودکار پاسخ عددی حواله، اجازهٔ دریافت پیامک را بدهید."
                },
                style = MaterialTheme.typography.bodySmall,
            )
            if (!allowed) {
                TextButton(onClick = { request.launch(Manifest.permission.RECEIVE_SMS) }) {
                    Text("اجازهٔ دریافت پیامک")
                }
            }
        }
    }
}
