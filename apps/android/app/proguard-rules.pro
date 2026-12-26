# Keep what is instantiated by reflection.
-keep class app.concurrent.android.widget.** { *; }
-keep class * extends androidx.glance.appwidget.GlanceAppWidgetReceiver { *; }
-keep class * extends androidx.work.CoroutineWorker { *; }
