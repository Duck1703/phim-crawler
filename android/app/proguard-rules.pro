# OkHttp, Coil and Media3 ship their own consumer rules. Keep readable crash
# traces without leaking source file names from the app's own classes.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
