# T032: SchachCallMediaModule reads this id to replace the projection
# service's notification with the one that has "Stop sharing".
-keepclassmembers class com.oney.WebRTCModule.MediaProjectionService {
    static int NOTIFICATION_ID;
}
