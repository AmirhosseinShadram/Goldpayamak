package ir.goldpayamak.unified;
import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.telephony.SmsManager;
import org.json.JSONObject;
import java.util.ArrayList;

public final class SmsQueueService extends Service {
    private static SmsQueueService active;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private String inFlight=null;
    private long dispatched;
    static void wake(){if(active!=null)active.handler.post(active::step);}
    @Override public void onCreate(){super.onCreate();active=this;}
    @Override public int onStartCommand(Intent i,int flags,int id){
        NotificationManager manager=getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=26)manager.createNotificationChannel(new NotificationChannel("gp_sms","ارسال پیامک گلدپیامک",NotificationManager.IMPORTANCE_LOW));
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,"gp_sms"):new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_dialog_email).setContentTitle("گلدپیامک").setContentText("ارسال پیامک‌های تأییدشده").setOngoing(true);
        startForeground(101,b.build());handler.removeCallbacksAndMessages(null);step();return START_NOT_STICKY;
    }
    private PendingIntent result(String a,int part,boolean delivery){
        Intent i=new Intent(this,SmsResultReceiver.class).setData(Uri.parse("goldpayamak-sms://"+a+"/"+part+"/"+(delivery?"delivery":"sent")));
        i.putExtra("attempt",a).putExtra("part",part).putExtra("delivery",delivery);
        return PendingIntent.getBroadcast(this,0,i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    private void step(){
        handler.removeCallbacksAndMessages(null);
        if(inFlight!=null&&QueueStore.isSending(this,inFlight)&&SystemClock.elapsedRealtime()-dispatched<90000){
            handler.postDelayed(this::step,1200);return;
        }
        inFlight=null;
        JSONObject job=QueueStore.next(this);
        if(job==null){stopForeground(true);stopSelf();return;}
        String a=job.optString("attempt");
        try{
            SmsManager sms=job.getInt("sim")<0?SmsManager.getDefault():SmsManager.getSmsManagerForSubscriptionId(job.getInt("sim"));
            String number=job.getString("phone");ArrayList<String> parts=sms.divideMessage(job.getString("body"));
            if(parts.isEmpty())throw new IllegalArgumentException();
            ArrayList<PendingIntent> sent=new ArrayList<>(),delivered=new ArrayList<>();
            for(int p=0;p<parts.size();p++){sent.add(result(a,p,false));delivered.add(result(a,p,true));}
            QueueStore.start(this,a,parts.size());inFlight=a;dispatched=SystemClock.elapsedRealtime();
            if(parts.size()==1)sms.sendTextMessage(number,null,parts.get(0),sent.get(0),delivered.get(0));
            else sms.sendMultipartTextMessage(number,null,parts,sent,delivered);
        }catch(Exception e){try{QueueStore.fail(this,a);}catch(Exception ignored){}inFlight=null;}
        handler.postDelayed(this::step,1500);
    }
    @Override public void onDestroy(){handler.removeCallbacksAndMessages(null);if(active==this)active=null;super.onDestroy();}
    @Override public IBinder onBind(Intent i){return null;}
}
