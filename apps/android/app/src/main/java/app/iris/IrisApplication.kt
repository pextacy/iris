package app.iris

import android.app.Application
import app.iris.firebase.FirebaseInit

class IrisApplication : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        FirebaseInit.init(this) // optional; offline mode when not configured
        container = AppContainer(this)
        container.start()
    }
}
