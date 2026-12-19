package com.hamz.app;
import android.Manifest;import android.app.Activity;import android.content.Intent;import android.content.pm.PackageManager;import android.net.Uri;import android.os.Bundle;import android.speech.*;import android.webkit.*;import androidx.webkit.WebViewAssetLoader;import org.json.JSONObject;import android.speech.tts.TextToSpeech;import java.util.ArrayList;import java.util.Locale;
/** HAMZ shell: WebView hosting the web app + a small native bridge (call, open app, speech). */
public class MainActivity extends Activity {
 TextToSpeech tts;WebView w; ValueCallback<Uri[]> fcb; SpeechRecognizer sr;
 @Override protected void onCreate(Bundle b){super.onCreate(b);
  requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO,Manifest.permission.CAMERA,Manifest.permission.CALL_PHONE},1);
  tts=new TextToSpeech(this,null);w=new WebView(this);setContentView(w);
  WebSettings s=w.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
  final WebViewAssetLoader l=new WebViewAssetLoader.Builder().addPathHandler("/assets/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
  w.setWebViewClient(new WebViewClient(){@Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){return l.shouldInterceptRequest(r.getUrl());}});
  w.setWebChromeClient(new WebChromeClient(){@Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams p){if(fcb!=null)fcb.onReceiveValue(null);fcb=cb;try{startActivityForResult(p.createIntent(),2);}catch(Exception e){fcb=null;return false;}return true;}});
  w.addJavascriptInterface(new Bridge(),"Android");
  w.loadUrl("https://appassets.androidplatform.net/assets/index.html");}
 @Override protected void onActivityResult(int rq,int rs,Intent d){if(rq==2&&fcb!=null){fcb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(rs,d));fcb=null;}}
 @Override public void onBackPressed(){if(w.canGoBack())w.goBack();else super.onBackPressed();}
 void js(String t,String e){w.evaluateJavascript("window.onNativeSpeech("+(t==null?"null":JSONObject.quote(t))+","+(e==null?"null":JSONObject.quote(e))+")",null);}
 class Bridge{
  @JavascriptInterface public String call(String n){if(!n.matches("\\+?[0-9]{4,15}"))return "Invalid number";
   if(checkSelfPermission(Manifest.permission.CALL_PHONE)!=PackageManager.PERMISSION_GRANTED)return "Call permission not granted. Allow Phone permission for HAMZ in Android settings.";
   try{startActivity(new Intent(Intent.ACTION_CALL,Uri.parse("tel:"+n)));return "Call started.";}catch(Exception e){return "Call failed: "+e.getMessage();}}
  @JavascriptInterface public String openApp(String p){try{Intent i=getPackageManager().getLaunchIntentForPackage(p);if(i==null)return "App not installed: "+p;startActivity(i);return "Opened "+p;}catch(Exception e){return "Open failed: "+e.getMessage();}}
  @JavascriptInterface public void speak(final String t,final String lang,final float rate){runOnUiThread(new Runnable(){public void run(){tts.setLanguage(Locale.forLanguageTag(lang));tts.setSpeechRate(rate);tts.speak(t,TextToSpeech.QUEUE_FLUSH,null,"hamz");}});}
  @JavascriptInterface public void stopSpeak(){runOnUiThread(new Runnable(){public void run(){tts.stop();}});}
  @JavascriptInterface public void stop(){runOnUiThread(new Runnable(){public void run(){if(sr!=null)sr.cancel();}});}
  @JavascriptInterface public void listen(final String lang){runOnUiThread(new Runnable(){public void run(){
   if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){js(null,"permission not granted");return;}
   if(!SpeechRecognizer.isRecognitionAvailable(MainActivity.this)){js(null,"speech recognition unavailable on this phone");return;}
   if(sr!=null)sr.destroy();sr=SpeechRecognizer.createSpeechRecognizer(MainActivity.this);
   sr.setRecognitionListener(new RecognitionListener(){
    public void onReadyForSpeech(Bundle p){} public void onBeginningOfSpeech(){} public void onRmsChanged(float v){} public void onBufferReceived(byte[] b){} public void onEndOfSpeech(){} public void onPartialResults(Bundle p){} public void onEvent(int t,Bundle p){}
    public void onError(int e){js(null,"error "+e+" (no speech heard or language pack missing)");}
    public void onResults(Bundle r){ArrayList<String> a=r.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);if(a!=null&&!a.isEmpty())js(a.get(0),null);else js(null,"nothing heard");}});
   Intent i=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);i.putExtra(RecognizerIntent.EXTRA_LANGUAGE,lang);sr.startListening(i);}});}
 }
}
