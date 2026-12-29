package ir.goldpayamak.unified;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
public final class SmsResultReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c,Intent i){
        try{
            QueueStore.result(c,i.getStringExtra("attempt"),i.getIntExtra("part",-1),i.getBooleanExtra("delivery",false),getResultCode()==Activity.RESULT_OK);
            SmsQueueService.wake();
        }catch(Exception ignored){}
    }
}
