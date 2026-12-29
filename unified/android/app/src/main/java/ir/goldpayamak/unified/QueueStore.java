package ir.goldpayamak.unified;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Iterator;

/** Local transport journal only. Authoritative transaction history lives on the Site. */
final class QueueStore {
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("sms_journal",Context.MODE_PRIVATE); }
    private static JSONObject read(Context c) {
        try { return new JSONObject(prefs(c).getString("jobs","{}")); }
        catch(Exception e){ throw new IllegalStateException("Unable to read SMS journal",e); }
    }
    private static void save(Context c,JSONObject jobs) {
        if(!prefs(c).edit().putString("jobs",jobs.toString()).commit())throw new IllegalStateException("Unable to save SMS journal");
    }
    static synchronized void add(Context c,String user,JSONArray items,int sim) throws Exception {
        JSONObject all=read(c);
        // Validate everything before recording anything.
        for(int i=0;i<items.length();i++){
            JSONObject j=items.getJSONObject(i);
            String a=j.getString("attempt"),phone=j.getString("phone"),body=j.getString("body");
            if(!a.matches("[a-zA-Z0-9_-]{1,100}")||!phone.matches("09[0-9]{9}")||body.isEmpty()||body.length()>2500||
               !j.getString("entryId").matches("[a-zA-Z0-9_-]{1,100}")||!j.getString("versionId").matches("[a-zA-Z0-9_-]{1,100}")||
               j.getInt("index")<0||j.getInt("index")>9)throw new IllegalArgumentException("Invalid SMS job");
            if(all.has(a)) throw new IllegalStateException("SMS already queued");
        }
        for(int i=0;i<items.length();i++){
            JSONObject j=new JSONObject(items.getJSONObject(i).toString());
            j.put("user",user);j.put("sim",sim);j.put("status","queued");j.put("created",System.currentTimeMillis());j.put("ack","");
            all.put(j.getString("attempt"),j);
        }
        save(c,all);
    }
    static synchronized JSONObject next(Context c) {
        JSONObject all=read(c),best=null;
        for(Iterator<String> i=all.keys();i.hasNext();){JSONObject j=all.optJSONObject(i.next());if(j!=null&&"queued".equals(j.optString("status"))&&(best==null||j.optLong("created")<best.optLong("created")))best=j;}
        return best;
    }
    static synchronized void start(Context c,String attempt,int parts) throws Exception {
        JSONObject all=read(c),j=all.getJSONObject(attempt);
        if(!"queued".equals(j.getString("status")))throw new IllegalStateException("Already dispatched");
        j.put("parts",parts);j.put("sentParts",new JSONObject());j.put("deliveryParts",new JSONObject());j.put("status","sending");
        // Remove the SMS body from durable storage before dispatch; never automatically resend unknown messages.
        j.remove("body");j.remove("phone");save(c,all);
    }
    static synchronized boolean isSending(Context c,String a) {
        JSONObject j=read(c).optJSONObject(a);return j!=null&&"sending".equals(j.optString("status"));
    }
    static synchronized void fail(Context c,String a) throws Exception {
        JSONObject all=read(c),j=all.optJSONObject(a);
        if(j!=null&&("queued".equals(j.optString("status"))||"sending".equals(j.optString("status")))){
            j.put("status","failed");j.remove("body");j.remove("phone");save(c,all);
        }
    }
    static synchronized void result(Context c,String a,int part,boolean delivered,boolean ok) throws Exception {
        JSONObject all=read(c),j=all.optJSONObject(a);
        if(j==null||j.optString("status").equals("failed")||j.optString("status").equals("delivered"))return;
        int n=j.optInt("parts");if(part<0||part>=n)return;
        JSONObject sent=j.getJSONObject("sentParts"),delivery=j.getJSONObject("deliveryParts");
        JSONObject target=delivered?delivery:sent;
        if(!target.has(""+part))target.put(""+part,ok);
        boolean sentAll=true,deliveredAll=true,sentFail=false;
        for(int i=0;i<n;i++){String k=""+i;sentAll &= sent.optBoolean(k,false);sentFail |= sent.has(k)&&!sent.optBoolean(k);deliveredAll &= delivery.optBoolean(k,false);}
        if(sentFail)j.put("status","failed");
        else if(sentAll&&deliveredAll)j.put("status","delivered");
        else if(sentAll)j.put("status","sent");
        save(c,all);
    }
    static synchronized JSONArray events(Context c,String user) throws Exception {
        JSONObject all=read(c);JSONArray out=new JSONArray();
        for(Iterator<String> it=all.keys();it.hasNext();){
            JSONObject j=all.getJSONObject(it.next());String status=j.getString("status");
            if(!j.getString("user").equals(user)||status.equals("queued")||status.equals(j.optString("ack")))continue;
            JSONObject e=new JSONObject();
            for(String k:new String[]{"entryId","versionId","attempt","status","index"})e.put(k,j.get(k));
            out.put(e);
        }
        return out;
    }
    static synchronized void ack(Context c,String user,String attempt,String status) throws Exception {
        JSONObject all=read(c),j=all.optJSONObject(attempt);
        if(j!=null&&user.equals(j.optString("user"))&&status.equals(j.optString("status"))){
            j.put("ack",status);save(c,all);
        }
    }
}
