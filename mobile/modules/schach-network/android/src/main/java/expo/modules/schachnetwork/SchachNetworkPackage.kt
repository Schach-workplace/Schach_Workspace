package expo.modules.schachnetwork

import android.app.Application
import android.content.Context
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import okhttp3.ConnectionPool
import okhttp3.Interceptor
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink

/** Sets the network client before the first request. React Native's fetch and expo/fetch both take it from here. */
class SchachNetworkPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) {
          OkHttpClientProvider.setOkHttpClientFactory(
            object : OkHttpClientFactory {
              override fun createNewNetworkModuleClient(): OkHttpClient {
                val connections = ConnectionPool()
                return OkHttpClientProvider.createClientBuilder(application)
                  .connectionPool(connections)
                  .addInterceptor(SendOnce(connections))
                  .build()
              }
            }
          )
        }
      }
    )
}

/**
 * When the connection breaks before the answer, OkHttp sends the same request again and tells nobody. The server may
 * have done the work already: then one hour of work is saved twice. A body that can be written only once stops
 * that. The app gets the error, looks at the server and decides itself (sendOnce). Reading is not changed.
 *
 * OkHttp checks a connection only after 10 quiet seconds, but a server may close it earlier. Without the hidden
 * repeat the request would then fail for nothing. So quiet connections are closed first, and this one gets a new one.
 */
internal class SendOnce(private val connections: ConnectionPool) : Interceptor {
  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val body = request.body ?: return chain.proceed(request)
    connections.evictAll()
    return chain.proceed(request.newBuilder().method(request.method, OnceBody(body)).build())
  }
}

private class OnceBody(private val body: RequestBody) : RequestBody() {
  override fun contentType(): MediaType? = body.contentType()

  override fun contentLength(): Long = body.contentLength()

  override fun isDuplex(): Boolean = body.isDuplex()

  override fun isOneShot(): Boolean = true

  override fun writeTo(sink: BufferedSink) = body.writeTo(sink)
}
