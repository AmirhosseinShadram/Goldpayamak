package ir.goldpayamak.unified;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.print.PrintManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.webkit.*;
import android.widget.*;
import java.util.*;
import org.json.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN="https://goldpayamakbot.ir";
    private WebView web,printView;
    private WebMessagePort bridge;
    private String contactId,smsSettingsId;
    private String plannedToken;
    private int plannedSim,plannedCount;
    private long plannedUntil;
    private int navigation=0;
    private boolean trusted(String address){
        if(address==null)return false;Uri u=Uri.parse(address);
        return "https".equals(u.getScheme())&&"goldpayamakbot.ir".equalsIgnoreCase(u.getHost())&&u.getPort()==-1&&u.getUserInfo()==null;
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.rgb(31,30,26));getWindow().setNavigationBarColor(Color.rgb(31,30,26));
        web=new WebView(this);setContentView(web);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString()+" GoldpayamakNative/5");
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptCookie(true);CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onJsBeforeUnload(WebView view,String url,String message,JsResult result){
                // The web page only raises beforeunload while synchronization is pending.
                // Do not discard unsaved data or show WebView's English dialog.
                result.cancel();
                Toast.makeText(MainActivity.this,"ابتدا منتظر ذخیره اطلاعات بمانید.",Toast.LENGTH_SHORT).show();
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon){navigation++;closePort();}
            @Override public void onPageFinished(WebView view,String url){if(trusted(url)&&trusted(view.getUrl()))connect();}
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
                Uri u=request.getUrl();if(!request.isForMainFrame())return false;
                if("https".equals(u.getScheme()))return false;
                if("sms".equals(u.getScheme())||"smsto".equals(u.getScheme()))return true;
                if("tel".equals(u.getScheme())||"mailto".equals(u.getScheme())){
                    if(trusted(view.getUrl()))try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception ignored){}
                }
                return true;
            }
            @Override public void onReceivedSslError(WebView v,SslErrorHandler h,android.net.http.SslError e){h.cancel();}
        });
        web.loadUrl(ORIGIN+"/");
    }
    private void closePort(){
        plannedToken=null;contactId=null;smsSettingsId=null;
        if(bridge!=null){try{bridge.close();}catch(Exception ignored){}bridge=null;}
    }
    private void connect(){
        if(bridge!=null)return;
        WebMessagePort[] ports=web.createWebMessageChannel();bridge=ports[0];final int nav=navigation;
        bridge.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort port,WebMessage message){if(nav==navigation&&port==bridge&&trusted(web.getUrl()))handle(message.getData());}
        });
        web.postWebMessage(new WebMessage("gp-native-v1",new WebMessagePort[]{ports[1]}),Uri.parse(ORIGIN));
    }
    private void reply(String id,Object value,String error){
        if(bridge==null||!trusted(web.getUrl()))return;
        try{JSONObject r=new JSONObject().put("id",id);if(error!=null)r.put("error",error);else r.put("result",value==null?JSONObject.NULL:value);bridge.postMessage(new WebMessage(r.toString()));}catch(Exception ignored){}
    }
    private void handle(String raw){
        String id="";
        try{
            if(raw==null||raw.length()>1500000)return;
            JSONObject o=new JSONObject(raw);id=o.getString("id");String method=o.getString("method");JSONObject p=o.optJSONObject("params");if(p==null)p=new JSONObject();
            switch(method){
                case "prepare": {
                    int count=p.getInt("count");if(count<1||count>10)throw new IllegalArgumentException();
                    // Sending never opens a runtime permission prompt; the settings flow is separate.
                    plannedToken=null;
                    if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED)
                        reply(id,null,"اجازه ارسال پیامک داده نشد.");
                    else chooseSim(id,count);
                    break;
                }
                case "smsPermissionInfo":
                    reply(id,new JSONObject().put("canOpenSettings",true)
                        .put("granted",checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED)
                        .put("silentPrepare",true).put("requestAfterSettings",true)
                        .put("canRequestInitial",canRequestInitialSms()),null);break;
                case "requestInitialSmsPermission":
                    // Only an explicit user send gesture initiates a first permission request.
                    if(smsSettingsId!=null)throw new IllegalStateException();
                    if(checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED){
                        reply(id,new JSONObject().put("granted",true),null);break;
                    }
                    if(!canRequestInitialSms()){
                        reply(id,new JSONObject().put("granted",false),null);break;
                    }
                    smsSettingsId=id;
                    getPreferences(MODE_PRIVATE).edit().putBoolean("smsPermissionRequested",true).apply();
                    try{requestPermissions(new String[]{Manifest.permission.SEND_SMS},32);}
                    catch(Exception e){finishSmsPermission();}
                    break;
                case "openSmsSettings":
                    // Open settings for this package only; Android/user still governs its permissions.
                    if(p.optBoolean("requestPermission",false)){
                        if(smsSettingsId!=null)throw new IllegalStateException();
                        smsSettingsId=id;
                        try{startActivityForResult(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.fromParts("package",getPackageName(),null)),31);}
                        catch(Exception e){smsSettingsId=null;throw e;}
                    }else{
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.fromParts("package",getPackageName(),null)));
                        reply(id,true,null);
                    }
                    break;
                case "enqueue":{
                    String token=p.getString("plan");JSONArray jobs=p.getJSONArray("jobs");String user=p.getString("user");
                    if(plannedToken==null||!plannedToken.equals(token)||SystemClock.elapsedRealtime()>plannedUntil||jobs.length()!=plannedCount||user.isEmpty()||user.length()>256)throw new IllegalArgumentException();
                    plannedToken=null;
                    QueueStore.add(this,user,jobs,plannedSim);
                    Intent i=new Intent(this,SmsQueueService.class);
                    if(Build.VERSION.SDK_INT>=26)startForegroundService(i);else startService(i);
                    reply(id,true,null);break;
                }
                case "events":reply(id,QueueStore.events(this,p.getString("user")),null);break;
                case "ack":QueueStore.ack(this,p.getString("user"),p.getString("attempt"),p.getString("status"));reply(id,true,null);break;
                case "contact":{
                    if(contactId!=null)throw new IllegalStateException();
                    contactId=id;startActivityForResult(new Intent(Intent.ACTION_PICK,ContactsContract.CommonDataKinds.Phone.CONTENT_URI),30);break;
                }
                case "print":print(id,p.getString("title"),p.getString("html"));break;
                default:reply(id,null,"فرمان پشتیبانی نمی‌شود.");
            }
        }catch(Exception e){reply(id,null,"عملیات دستگاه انجام نشد؛ دسترسی‌ها و سیم‌کارت را بررسی کنید.");}
    }
    private void chooseSim(String id,int count){
        final int nav=navigation;List<SubscriptionInfo> subs=null;
        if(checkSelfPermission(Manifest.permission.READ_PHONE_STATE)==PackageManager.PERMISSION_GRANTED)
            try{subs=getSystemService(SubscriptionManager.class).getActiveSubscriptionInfoList();}catch(Exception ignored){}
        final List<SubscriptionInfo> sims=subs==null?Collections.emptyList():subs;
        if(sims.isEmpty()){issuePlan(id,count,-1,nav);return;}
        if(sims.size()==1){issuePlan(id,count,sims.get(0).getSubscriptionId(),nav);return;}
        String[] names=new String[sims.size()];
        for(int i=0;i<names.length;i++)names[i]="سیم‌کارت "+(sims.get(i).getSimSlotIndex()+1)+" · "+sims.get(i).getDisplayName();
        new AlertDialog.Builder(this).setTitle("سیم‌کارت ارسال").setItems(names,(d,w)->issuePlan(id,count,sims.get(w).getSubscriptionId(),nav))
            .setNegativeButton("انصراف",(d,w)->reply(id,null,null)).setOnCancelListener(d->reply(id,null,null)).show();
    }
    private void issuePlan(String id,int count,int sim,int nav){
        if(navigation!=nav||!trusted(web.getUrl()))return;
        if(checkSelfPermission(Manifest.permission.SEND_SMS)!=PackageManager.PERMISSION_GRANTED){reply(id,null,"اجازه ارسال پیامک داده نشد.");return;}
        // The explicit send button (and SIM selection when needed) is the confirmation.
        plannedToken=UUID.randomUUID().toString();plannedSim=sim;plannedCount=count;plannedUntil=SystemClock.elapsedRealtime()+120000;
        try{reply(id,new JSONObject().put("token",plannedToken),null);}catch(Exception ignored){}
    }
    private boolean canRequestInitialSms(){
        if(checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED)return false;
        return !getPreferences(MODE_PRIVATE).getBoolean("smsPermissionRequested",false)
            ||shouldShowRequestPermissionRationale(Manifest.permission.SEND_SMS);
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==31&&smsSettingsId!=null){
            if(checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED){finishSmsPermission();return;}
            final String pending=smsSettingsId;
            new AlertDialog.Builder(this).setTitle("فعال‌سازی پیامک")
                .setMessage("آیا اجازهٔ تنظیمات محدودشده را فعال کردید؟ اگر فعال کرده‌اید ادامه دهید تا اندروید مجوز پیامک را درخواست کند.")
                .setPositiveButton("ادامه",(d,w)->{
                    if(!pending.equals(smsSettingsId)||!trusted(web.getUrl()))return;
                    try{requestPermissions(new String[]{Manifest.permission.SEND_SMS},32);}
                    catch(Exception e){finishSmsPermission();}
                })
                .setNegativeButton("انصراف",(d,w)->finishSmsPermission()).setOnCancelListener(d->finishSmsPermission()).show();
            return;
        }
        if(request!=30||contactId==null)return;String id=contactId;contactId=null;
        if(result!=RESULT_OK||data==null){reply(id,null,null);return;}
        try(Cursor c=getContentResolver().query(data.getData(),new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,ContactsContract.CommonDataKinds.Phone.NUMBER},null,null,null)){
            if(c!=null&&c.moveToFirst()){reply(id,new JSONObject().put("name",c.getString(0)).put("phone",c.getString(1)),null);return;}
            reply(id,null,"مخاطب پیدا نشد.");
        }catch(Exception e){reply(id,null,"خواندن شماره مخاطب ممکن نشد.");}
    }
    private void finishSmsPermission(){
        if(smsSettingsId==null)return;String id=smsSettingsId;smsSettingsId=null;
        boolean granted=checkSelfPermission(Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED;
        if(granted)getPreferences(MODE_PRIVATE).edit().remove("smsPermissionRequested").apply();
        try{reply(id,new JSONObject().put("granted",granted)
            .put("rationale",!granted&&shouldShowRequestPermissionRationale(Manifest.permission.SEND_SMS)),null);}
        catch(Exception e){reply(id,null,"بررسی مجوز پیامک ممکن نشد.");}
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request==32)finishSmsPermission();
    }
    private void print(String id,String title,String markup){
        if(markup.length()>1000000){reply(id,null,"حجم گزارش بیش از حد است.");return;}
        // Isolated, script-disabled print view; generated HTML contains only the report.
        printView=new WebView(this);printView.getSettings().setJavaScriptEnabled(false);printView.getSettings().setAllowFileAccess(false);printView.getSettings().setAllowContentAccess(false);
        printView.setWebViewClient(new WebViewClient(){boolean done=false;
            @Override public void onPageFinished(WebView v,String url){if(done)return;done=true;
                try{PrintManager pm=getSystemService(PrintManager.class);pm.print("Goldpayamak report",v.createPrintDocumentAdapter("Goldpayamak report"),null);reply(id,true,null);}
                catch(Exception e){reply(id,null,"چاپ گزارش ممکن نشد.");}
            }});
        printView.loadDataWithBaseURL(ORIGIN+"/","<!doctype html><html dir='rtl'><meta charset='utf-8'><style>@font-face{font-family:noto;src:url('/assets/NotoNaskhArabic-Regular.ttf')}body{font:14px noto,sans-serif;color:#222;background:white;padding:12px}h2{font-size:16px;background:#eee;padding:6px}time{float:left;font-size:12px}p{white-space:pre-wrap}table{border-collapse:collapse;width:100%;margin-bottom:12px}td,th{border:1px solid #bbb;padding:5px;text-align:center}th{background:#eee}.print-entry{break-inside:avoid}bdi{direction:ltr}</style>"+markup+"</html>","text/html","UTF-8",null);
    }
    @Override public void onBackPressed(){
        if(web.canGoBack()){web.goBack();return;}
        if(!trusted(web.getUrl())){super.onBackPressed();return;}
        web.evaluateJavascript("Boolean(window.gpAccount && window.gpAccount.pending())",value->{
            if("true".equals(value))Toast.makeText(this,"ابتدا منتظر ذخیره اطلاعات بمانید.",Toast.LENGTH_SHORT).show();
            else if("false".equals(value))super.onBackPressed();
        });
    }
    @Override protected void onDestroy(){closePort();if(web!=null)web.destroy();if(printView!=null)printView.destroy();super.onDestroy();}
}
