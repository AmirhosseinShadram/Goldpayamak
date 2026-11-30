package ir.goldpayamak.issuer

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Lock
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import ir.goldpayamak.core.Digits
import ir.goldpayamak.core.Jalali
import ir.goldpayamak.core.LicenseType
import ir.goldpayamak.core.OfflineLicense
import java.io.File
import java.security.PrivateKey
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class IssuerActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val store = IssuerStore(applicationContext)
        val portableIssuer = PortableIssuer(applicationContext)
        setContent {
            MaterialTheme(
                colorScheme = lightColorScheme(
                    primary = Color(0xFF6C501A),
                    onPrimary = Color.White,
                    primaryContainer = Color(0xFFF5E8CA),
                    onPrimaryContainer = Color(0xFF35290D),
                    secondaryContainer = Color(0xFFF0E5CE),
                    onSecondaryContainer = Color(0xFF382E1C),
                    surface = Color(0xFFFFFCF7),
                    surfaceContainer = Color(0xFFF5F0E7),
                    surfaceContainerLow = Color(0xFFF9F5EE),
                    background = Color(0xFFF9F5EE),
                    onSurface = Color(0xFF242118),
                    onSurfaceVariant = Color(0xFF625B4E),
                    outline = Color(0xFF827967),
                    outlineVariant = Color(0xFFDED4C3),
                    error = Color(0xFF9C3028),
                ),
                shapes = Shapes(medium = RoundedCornerShape(14.dp), large = RoundedCornerShape(20.dp)),
            ) {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    IssuerScreen(store, portableIssuer)
                }
            }
        }
    }
}

private enum class Page(val title: String) {
    ISSUE("صدور"), HISTORY("سوابق"), KEY("مدیریت کلید"),
}

private enum class PasswordAction { OPEN_KEY, IMPORT_KEY, EXPORT_HISTORY, RESTORE_HISTORY }

private val LicenseType.label: String
    get() = when (this) {
        LicenseType.APP -> "فعال‌سازی برنامه"
        LicenseType.MULTIPLE_NAMES -> "افزونهٔ چندنام"
    }

private val IssuedLicense.type: LicenseType
    get() = if (code.startsWith(LicenseType.MULTIPLE_NAMES.codePrefix)) LicenseType.MULTIPLE_NAMES else LicenseType.APP

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun IssuerScreen(store: IssuerStore, portableIssuer: PortableIssuer) {
    var page by rememberSaveable { mutableStateOf(Page.ISSUE) }
    var type by rememberSaveable { mutableStateOf(LicenseType.APP) }
    var name by rememberSaveable { mutableStateOf("") }
    var request by rememberSaveable { mutableStateOf("") }
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf<LicenseType?>(null) }
    var entries by remember { mutableStateOf(emptyList<IssuedLicense>()) }
    var result by remember { mutableStateOf<IssuedLicense?>(null) }
    var delete by remember { mutableStateOf<IssuedLicense?>(null) }
    var hasKey by remember { mutableStateOf(portableIssuer.hasKey) }
    var unlockedKey by remember { mutableStateOf<PrivateKey?>(null) }
    var passwordAction by remember { mutableStateOf<PasswordAction?>(null) }
    var selectedFile by remember { mutableStateOf<Uri?>(null) }
    var pendingBackup by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(true) }
    var feedback by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    val latinText = MaterialTheme.typography.bodyLarge.copy(textDirection = TextDirection.Ltr)

    fun runOperation(error: String, block: suspend () -> Unit) {
        busy = true
        feedback = null
        scope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: KeyFileError) {
                feedback = e.message
            } catch (_: Exception) {
                feedback = error
            } finally {
                busy = false
            }
        }
    }

    fun copyCode(code: String) {
        clipboard.setText(AnnotatedString(code))
        feedback = "کد لایسنس کپی شد."
    }

    fun shareCode(code: String) {
        try {
            val intent = Intent(Intent.ACTION_SEND).apply {
                this.type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, code)
            }
            context.startActivity(Intent.createChooser(intent, "اشتراک‌گذاری کد لایسنس"))
        } catch (_: ActivityNotFoundException) {
            feedback = "برای اشتراک‌گذاری، کد را کپی کنید."
        }
    }

    LaunchedEffect(store) {
        try {
            entries = withContext(Dispatchers.IO) { store.list() }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            feedback = "خواندن سوابق انجام نشد."
        } finally {
            busy = false
        }
    }
    BackHandler(enabled = page != Page.ISSUE && !busy) { page = Page.ISSUE; feedback = null }

    val pickKey = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            selectedFile = uri
            passwordAction = PasswordAction.IMPORT_KEY
        }
    }
    val pickBackup = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            selectedFile = uri
            passwordAction = PasswordAction.RESTORE_HISTORY
        }
    }
    val saveBackup = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val backup = pendingBackup?.let { File(context.cacheDir, it) }
        pendingBackup = null
        if (uri == null) {
            backup?.delete()
        } else if (backup == null) {
            feedback = "پشتیبان آماده پیدا نشد. دوباره خروجی بگیرید."
        } else runOperation("ذخیرهٔ پشتیبان انجام نشد.") {
            withContext(Dispatchers.IO) {
                try {
                    backup.inputStream().use { input ->
                        requireNotNull(context.contentResolver.openOutputStream(uri, "wt")).use { input.copyTo(it) }
                    }
                } finally {
                    backup.delete()
                }
            }
            feedback = "پشتیبان رمزدار ذخیره شد."
        }
    }

    passwordAction?.let { action ->
        val source = selectedFile
        val creating = action == PasswordAction.EXPORT_HISTORY
        val history = creating || action == PasswordAction.RESTORE_HISTORY
        PasswordDialog(
            title = if (history) "رمز پشتیبان سوابق" else "رمز کلید خصوصی",
            creating = creating,
            onDismiss = { passwordAction = null; selectedFile = null },
            onSubmit = { secret ->
                passwordAction = null
                selectedFile = null
                val error = when (action) {
                    PasswordAction.EXPORT_HISTORY -> "آماده‌سازی پشتیبان انجام نشد."
                    PasswordAction.RESTORE_HISTORY -> "بازیابی انجام نشد. رمز و فایل پشتیبان را بررسی کنید."
                    else -> "خواندن کلید انجام نشد. فایل و رمز را بررسی کنید."
                }
                runOperation(error) {
                    try {
                        when (action) {
                            PasswordAction.OPEN_KEY, PasswordAction.IMPORT_KEY -> {
                                unlockedKey = withContext(Dispatchers.IO) {
                                    if (source == null) portableIssuer.unlock(secret) else portableIssuer.import(source, secret)
                                }
                                hasKey = true
                                feedback = "کلید با گلدپیامک سازگار و آمادهٔ صدور است."
                            }
                            PasswordAction.EXPORT_HISTORY -> {
                                val backup = withContext(Dispatchers.IO) {
                                    val encrypted = HistoryBackup.encrypt(store.list(), secret)
                                    val file = File.createTempFile("issuer-history-", ".gpb", context.cacheDir)
                                    try {
                                        file.writeBytes(encrypted)
                                        file
                                    } catch (e: Exception) {
                                        file.delete()
                                        throw e
                                    }
                                }
                                pendingBackup = backup.name
                                saveBackup.launch("goldpayamak-issuer-history.gpb")
                            }
                            PasswordAction.RESTORE_HISTORY -> {
                                val (count, restored) = withContext(Dispatchers.IO) {
                                    val records = requireNotNull(context.contentResolver.openInputStream(requireNotNull(source)))
                                        .use { HistoryBackup.decrypt(it, secret) }
                                    store.restore(records) to store.list()
                                }
                                entries = restored
                                feedback = "${Digits.toPersian(count.toString())} سابقه بازیابی شد."
                            }
                        }
                    } finally {
                        secret.fill('\u0000')
                    }
                }
            },
        )
    }

    delete?.let { entry ->
        AlertDialog(
            onDismissRequest = { delete = null },
            title = { Text("حذف سابقهٔ صدور") },
            text = { Text("سابقهٔ «${entry.name}» حذف شود؟ کد صادرشده همچنان معتبر می‌ماند.") },
            confirmButton = {
                TextButton(onClick = {
                    delete = null
                    runOperation("حذف سابقه انجام نشد.") {
                        withContext(Dispatchers.IO) { store.delete(entry.id) }
                        entries = entries.filterNot { it.id == entry.id }
                        if (result?.id == entry.id) result = null
                        feedback = "سابقه حذف شد."
                    }
                }) { Text("حذف", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { delete = null }) { Text("انصراف") } },
        )
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Column {
                TopAppBar(
                    title = {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Image(painterResource(R.drawable.issuer_gold_bars), null, Modifier.size(34.dp))
                            Text("صدور لایسنس گلدپیامک", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
                )
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            }
        },
        bottomBar = {
            Surface(shadowElevation = 3.dp) {
                NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                    Page.entries.forEach { tab ->
                        NavigationBarItem(
                            selected = tab == page, enabled = !busy,
                            onClick = { page = tab; feedback = null },
                            icon = {
                                val icon = when (tab) {
                                    Page.ISSUE -> Icons.Default.Add
                                    Page.HISTORY -> Icons.Default.List
                                    Page.KEY -> Icons.Default.Lock
                                }
                                Icon(icon, contentDescription = null)
                            },
                            label = { Text(tab.title) },
                        )
                    }
                }
            }
        },
    ) { padding ->
        key(page) {
            LazyColumn(
                Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding(),
                contentPadding = PaddingValues(horizontal = 20.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                feedback?.let { message ->
                    item { Text(message, style = MaterialTheme.typography.bodyMedium) }
                }
                when (page) {
                    Page.ISSUE -> {
                        item {
                            Text("صدور لایسنس", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(10.dp))
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = MaterialTheme.shapes.large,
                                color = MaterialTheme.colorScheme.primaryContainer,
                            ) {
                                Row(
                                    Modifier.padding(start = 14.dp, end = 8.dp, top = 6.dp, bottom = 6.dp).heightIn(min = 48.dp),
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Icon(Icons.Default.Lock, contentDescription = null, Modifier.size(18.dp))
                                    Text(when {
                                        unlockedKey != null -> "کلید آمادهٔ صدور"
                                        hasKey -> "کلید قفل است"
                                        else -> "کلید خصوصی وارد نشده"
                                    }, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                                    if (unlockedKey == null) {
                                        TextButton(enabled = !busy, onClick = {
                                            if (hasKey) passwordAction = PasswordAction.OPEN_KEY else page = Page.KEY
                                        }) { Text(if (hasKey) "باز کردن کلید" else "مدیریت کلید") }
                                    }
                                }
                            }
                        }
                        item {
                            Text("نوع لایسنس", style = MaterialTheme.typography.titleMedium)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                LicenseType.entries.forEach { option ->
                                    FilterChip(selected = type == option, enabled = !busy,
                                        onClick = { type = option }, label = { Text(option.label) })
                                }
                            }
                        }
                        item {
                            OutlinedTextField(
                                name, { name = it.take(100) }, enabled = !busy,
                                label = { Text("نام مشتری") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        item {
                            val invalid = request.isNotBlank() && !OfflineLicense.isRequestCode(request.trim())
                            OutlinedTextField(
                                request, { request = it.take(80) }, enabled = !busy,
                                label = { Text("کد درخواست گوشی مشتری") }, textStyle = latinText,
                                singleLine = true, modifier = Modifier.fillMaxWidth(), isError = invalid,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false),
                                trailingIcon = {
                                    TextButton(enabled = !busy, onClick = {
                                        clipboard.getText()?.text?.let { request = it.trim().take(80) }
                                    }) { Text("چسباندن") }
                                },
                                supportingText = if (invalid) {
                                    { Text("کد درخواست باید ۲۲ نویسه باشد. کد مشتری را کامل کپی کنید.") }
                                } else null,
                            )
                        }
                        item {
                            Button(
                                enabled = !busy && unlockedKey != null && name.isNotBlank() &&
                                    OfflineLicense.isRequestCode(request.trim()),
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                                onClick = {
                                    val key = unlockedKey ?: return@Button
                                    val customer = name.trim()
                                    val device = request.trim()
                                    val selectedType = type
                                    runOperation("صدور یا ذخیرهٔ کد انجام نشد.") {
                                        val issued = withContext(Dispatchers.IO) {
                                            store.record(customer, device, OfflineLicense.sign(key, device, selectedType))
                                        }
                                        entries = listOf(issued) + entries
                                        result = issued
                                        name = ""
                                        request = ""
                                    }
                                },
                            ) { Text("صدور کد ${type.label}") }
                        }
                        result?.let { issued ->
                            item {
                                LicenseRecord(issued, showCode = true, onCopy = { copyCode(issued.code) },
                                    onShare = { shareCode(issued.code) })
                            }
                        }
                    }
                    Page.HISTORY -> {
                        item { Text("سوابق صدور", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold) }
                        item {
                            OutlinedTextField(
                                query, { query = it }, singleLine = true,
                                label = { Text("جست‌وجوی نام یا کد درخواست") },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                FilterChip(selected = filter == null, onClick = { filter = null }, label = { Text("همه") })
                                LicenseType.entries.forEach { option ->
                                    FilterChip(selected = filter == option, onClick = { filter = option }, label = { Text(option.label) })
                                }
                            }
                        }
                        item {
                            OutlinedButton(onClick = { passwordAction = PasswordAction.EXPORT_HISTORY },
                                enabled = !busy && entries.isNotEmpty(), modifier = Modifier.fillMaxWidth()) {
                                Text("ذخیرهٔ پشتیبان رمزدار")
                            }
                            TextButton(onClick = { pickBackup.launch(arrayOf("*/*")) }, enabled = !busy) {
                                Text("بازیابی سوابق از فایل")
                            }
                        }
                        val search = query.trim()
                        val visible = entries.filter {
                            (filter == null || it.type == filter) &&
                                (it.name.contains(search, ignoreCase = true) || it.request.contains(search, ignoreCase = true))
                        }
                        if (visible.isEmpty()) item {
                            Text(if (entries.isEmpty()) "هنوز کدی صادر نشده است." else "سابقه‌ای پیدا نشد.")
                        }
                        items(visible, key = { it.id }) { entry ->
                            LicenseRecord(entry, showCode = false, onCopy = { copyCode(entry.code) },
                                onShare = { shareCode(entry.code) }, onDelete = { if (!busy) delete = entry })
                        }
                    }
                    Page.KEY -> {
                        item { Text("مدیریت کلید", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold) }
                        item {
                            Text(
                                when {
                                    unlockedKey != null -> "کلید با گلدپیامک سازگار و آمادهٔ صدور است."
                                    hasKey -> "کلید خصوصی در برنامه ذخیره شده و قفل است."
                                    else -> "فایل کلید خصوصی رمزدار (.pem) گلدپیامک را وارد کنید."
                                },
                                style = MaterialTheme.typography.titleMedium,
                            )
                        }
                        if (hasKey && unlockedKey == null) item {
                            Button(onClick = { passwordAction = PasswordAction.OPEN_KEY }, enabled = !busy) { Text("باز کردن کلید") }
                        }
                        item {
                            OutlinedButton(onClick = { pickKey.launch(arrayOf("*/*")) }, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                                Text("وارد کردن کلید خصوصی رمزدار (.pem)")
                            }
                            if (unlockedKey != null) {
                                TextButton(enabled = !busy, onClick = { unlockedKey = null; feedback = "کلید قفل شد." }) { Text("قفل کردن کلید") }
                            }
                        }
                        item {
                            Text("برای انتقال به گوشی دیگر، فایل کلید رمزدار را جدا از پشتیبان سوابق نگه دارید.",
                                style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LicenseRecord(
    entry: IssuedLicense,
    showCode: Boolean,
    onCopy: () -> Unit,
    onShare: () -> Unit,
    onDelete: (() -> Unit)? = null,
) {
    val latinText = MaterialTheme.typography.bodyMedium.copy(textDirection = TextDirection.Ltr)
    OutlinedCard(
        Modifier.fillMaxWidth(),
        colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surface),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(entry.name, style = MaterialTheme.typography.titleMedium)
            Surface(shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.secondaryContainer) {
                Text(entry.type.label, Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.labelMedium)
            }
            Text("${Jalali.fromMillis(entry.issuedAt).format()}  ${Jalali.timeOf(entry.issuedAt)}",
                style = MaterialTheme.typography.bodySmall)
            Text(entry.request, style = latinText)
            if (showCode) SelectionContainer { Text(entry.code, style = latinText) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                TextButton(onClick = onCopy) { Text("کپی کد") }
                TextButton(onClick = onShare) { Text("اشتراک‌گذاری") }
                if (onDelete != null) {
                    TextButton(onClick = onDelete) { Text("حذف", color = MaterialTheme.colorScheme.error) }
                }
            }
        }
    }
}

@Composable
private fun PasswordDialog(title: String, creating: Boolean, onDismiss: () -> Unit, onSubmit: (CharArray) -> Unit) {
    var password by remember { mutableStateOf("") }
    var repeatPassword by remember { mutableStateOf("") }
    val valid = if (creating) password.length >= HistoryBackup.MIN_PASSWORD_LENGTH && password == repeatPassword else password.isNotEmpty()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (creating) Text("رمزی با دست‌کم ۱۲ نویسه انتخاب کنید. برای بازیابی به همین رمز نیاز دارید.")
                OutlinedTextField(
                    password, { password = it }, label = { Text("رمز") },
                    singleLine = true, visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                )
                if (creating) {
                    OutlinedTextField(
                        repeatPassword, { repeatPassword = it }, label = { Text("تکرار رمز") },
                        singleLine = true, visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        isError = repeatPassword.isNotEmpty() && repeatPassword != password,
                    )
                }
            }
        },
        confirmButton = {
            TextButton(enabled = valid, onClick = { onSubmit(password.toCharArray()) }) { Text("ادامه") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("انصراف") } },
    )
}
