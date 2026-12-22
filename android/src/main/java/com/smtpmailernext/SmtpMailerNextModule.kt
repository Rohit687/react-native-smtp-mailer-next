package com.smtpmailernext

import android.net.Uri
import android.util.Base64
import android.webkit.MimeTypeMap
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.Date
import java.util.Properties
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import javax.activation.DataHandler
import javax.activation.DataSource
import javax.mail.AuthenticationFailedException
import javax.mail.Message
import javax.mail.MessagingException
import javax.mail.SendFailedException
import javax.mail.Session
import javax.mail.Transport
import javax.mail.internet.InternetAddress
import javax.mail.internet.MimeBodyPart
import javax.mail.internet.MimeMessage
import javax.mail.internet.MimeMultipart
import javax.mail.internet.MimeUtility
import javax.mail.util.ByteArrayDataSource
import javax.net.ssl.SSLException

class SmtpMailerNextModule(reactContext: ReactApplicationContext) :
  NativeSmtpMailerNextSpec(reactContext) {

  private val executor: ExecutorService = Executors.newCachedThreadPool()

  override fun sendMail(options: ReadableMap, promise: Promise) {
    executor.execute {
      try {
        val (message, recipients) = buildMessage(options)
        withTransport(options) { transport ->
          transport.sendMessage(message, recipients.toTypedArray())
        }
        val result = Arguments.createMap()
        result.putString("messageId", message.messageID)
        val accepted = Arguments.createArray()
        recipients.forEach { accepted.pushString(it.address) }
        result.putArray("accepted", accepted)
        promise.resolve(result)
      } catch (e: Throwable) {
        val (code, msg) = classify(e)
        promise.reject(code, msg, e)
      }
    }
  }

  override fun verify(options: ReadableMap, promise: Promise) {
    executor.execute {
      try {
        withTransport(options) { /* connect + auth is the whole check */ }
        promise.resolve(true)
      } catch (e: Throwable) {
        val (code, msg) = classify(e)
        promise.reject(code, msg, e)
      }
    }
  }

  override fun invalidate() {
    executor.shutdownNow()
    super.invalidate()
  }

  // ---------------------------------------------------------------- session

  private fun createSession(o: ReadableMap): Session {
    val security = o.getString("security") ?: "starttls"
    val timeout = o.getDouble("timeout").toLong().toString()
    val props = Properties().apply {
      put("mail.transport.protocol", "smtp")
      put("mail.smtp.host", o.getString("host"))
      put("mail.smtp.port", o.getInt("port").toString())
      put("mail.smtp.connectiontimeout", timeout)
      put("mail.smtp.timeout", timeout)
      put("mail.smtp.writetimeout", timeout)
      put("mail.smtp.localhost", o.getString("clientHostname") ?: "localhost")
      put("mail.smtp.ssl.checkserveridentity", "true")

      when (security) {
        "ssl" -> put("mail.smtp.ssl.enable", "true")
        "starttls" -> {
          put("mail.smtp.starttls.enable", "true")
          put("mail.smtp.starttls.required", "true")
        }
      }
      if (o.getBoolean("allowInvalidCertificates")) {
        put("mail.smtp.ssl.trust", "*")
        put("mail.smtp.ssl.checkserveridentity", "false")
      }

      val hasAuth = !o.getString("username").isNullOrEmpty()
      put("mail.smtp.auth", hasAuth.toString())
      if (hasAuth) {
        put(
          "mail.smtp.auth.mechanisms",
          when (o.getString("authMethod")) {
            "plain" -> "PLAIN"
            "login" -> "LOGIN"
            "xoauth2" -> "XOAUTH2"
            else -> "PLAIN LOGIN"
          }
        )
      }
    }
    return Session.getInstance(props)
  }

  private inline fun withTransport(o: ReadableMap, block: (Transport) -> Unit) {
    val session = createSession(o)
    val transport = session.getTransport("smtp")
    val user = o.getString("username").takeUnless { it.isNullOrEmpty() }
    val pass = o.getString("password").takeUnless { it.isNullOrEmpty() }
    try {
      transport.connect(o.getString("host"), o.getInt("port"), user, pass)
      block(transport)
    } finally {
      try {
        transport.close()
      } catch (_: Exception) {
      }
    }
  }

  // ---------------------------------------------------------------- message

  private fun address(map: ReadableMap?): InternetAddress? {
    if (map == null) return null
    val addr = map.getString("address") ?: return null
    val name = if (map.hasKey("name")) map.getString("name") else null
    return if (name.isNullOrEmpty()) InternetAddress(addr) else InternetAddress(addr, name, "UTF-8")
  }

  private fun addressList(o: ReadableMap, key: String): List<InternetAddress> {
    if (!o.hasKey(key) || o.isNull(key)) return emptyList()
    val arr = o.getArray(key) ?: return emptyList()
    return (0 until arr.size()).mapNotNull { address(arr.getMap(it)) }
  }

  private fun buildMessage(o: ReadableMap): Pair<MimeMessage, List<InternetAddress>> {
    val session = createSession(o)
    val from = address(o.getMap("from"))
      ?: throw SmtpException("E_INVALID_OPTIONS", "\"from\" is required")
    val to = addressList(o, "to")
    val cc = addressList(o, "cc")
    val bcc = addressList(o, "bcc")
    val messageId = "<${UUID.randomUUID()}@${from.address.substringAfter('@')}>"

    val message = object : MimeMessage(session) {
      override fun updateMessageID() {
        setHeader("Message-ID", messageId)
      }
    }
    message.setFrom(from)
    if (to.isNotEmpty()) message.setRecipients(Message.RecipientType.TO, to.toTypedArray())
    if (cc.isNotEmpty()) message.setRecipients(Message.RecipientType.CC, cc.toTypedArray())
    if (bcc.isNotEmpty()) message.setRecipients(Message.RecipientType.BCC, bcc.toTypedArray())
    if (o.hasKey("replyTo") && !o.isNull("replyTo")) {
      message.replyTo = arrayOf(address(o.getMap("replyTo")))
    }
    message.setSubject(o.getString("subject") ?: "", "UTF-8")
    message.sentDate = Date()
    message.setHeader("X-Mailer", "react-native-smtp-mailer-next")

    o.getMap("headers")?.let { headers ->
      val it = headers.keySetIterator()
      while (it.hasNextKey()) {
        val key = it.nextKey()
        message.setHeader(key, MimeUtility.encodeText(headers.getString(key) ?: "", "UTF-8", null))
      }
    }

    val text = if (o.hasKey("text")) o.getString("text") else null
    val html = if (o.hasKey("html")) o.getString("html") else null
    val attachments = o.getArray("attachments")
    val attachmentParts = (0 until (attachments?.size() ?: 0)).map {
      attachmentPart(attachments!!.getMap(it)!!)
    }

    val alternative = if (text != null && html != null) {
      MimeMultipart("alternative").apply {
        addBodyPart(MimeBodyPart().apply { setText(text, "UTF-8") })
        addBodyPart(MimeBodyPart().apply { setText(html, "UTF-8", "html") })
      }
    } else null

    if (attachmentParts.isEmpty()) {
      when {
        alternative != null -> message.setContent(alternative)
        html != null -> message.setText(html, "UTF-8", "html")
        else -> message.setText(text ?: "", "UTF-8")
      }
    } else {
      val bodyPart = MimeBodyPart().apply {
        when {
          alternative != null -> setContent(alternative)
          html != null -> setText(html, "UTF-8", "html")
          else -> setText(text ?: "", "UTF-8")
        }
      }
      val mixed = MimeMultipart("mixed")
      mixed.addBodyPart(bodyPart)
      attachmentParts.forEach { mixed.addBodyPart(it) }
      message.setContent(mixed)
    }
    message.saveChanges()
    return message to (to + cc + bcc)
  }

  private fun guessMime(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase()
    return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
  }

  private fun attachmentPart(a: ReadableMap): MimeBodyPart {
    val name = a.getString("name") ?: "attachment"
    val explicitMime = if (a.hasKey("mimeType")) a.getString("mimeType") else null
    val mime = explicitMime ?: guessMime(name)

    val source: DataSource = try {
      if (a.hasKey("data")) {
        ByteArrayDataSource(Base64.decode(a.getString("data"), Base64.DEFAULT), mime).also {
          it.name = name
        }
      } else {
        val path = a.getString("path")!!
        when {
          path.startsWith("content://") -> {
            val uri = Uri.parse(path)
            val resolver = reactApplicationContext.contentResolver
            val type = explicitMime ?: resolver.getType(uri) ?: mime
            val bytes = resolver.openInputStream(uri)?.use { it.readBytes() }
              ?: throw IOException("cannot open $path")
            ByteArrayDataSource(bytes, type).also { it.name = name }
          }
          else -> {
            val file = if (path.startsWith("file://")) File(Uri.parse(path).path!!) else File(path)
            if (!file.isFile || !file.canRead()) throw IOException("file not found or not readable: $path")
            TypedFileDataSource(file, mime, name)
          }
        }
      }
    } catch (e: IllegalArgumentException) {
      throw SmtpException("E_ATTACHMENT", "Attachment \"$name\": invalid base64 data")
    } catch (e: Exception) {
      throw SmtpException("E_ATTACHMENT", "Attachment \"$name\": ${e.message}")
    }

    return MimeBodyPart().apply {
      dataHandler = DataHandler(source)
      fileName = MimeUtility.encodeText(name, "UTF-8", null)
      disposition = MimeBodyPart.ATTACHMENT
    }
  }

  // ---------------------------------------------------------------- errors

  private fun classify(e: Throwable): Pair<String, String> {
    if (e is SmtpException) return e.code to (e.message ?: "")
    val causes = generateSequence(e) { it.cause.takeIf { c -> c !== it } }.toList()
    val msg = e.message ?: e.javaClass.simpleName
    return when {
      causes.any { it is AuthenticationFailedException } ->
        "E_AUTH" to "Authentication failed: ${msg.trim()}"
      causes.any { it is SocketTimeoutException } -> "E_TIMEOUT" to "Timed out: $msg"
      causes.any { it is SSLException } -> "E_TLS" to "TLS error: ${causes.first { it is SSLException }.message}"
      msg.contains("STARTTLS", ignoreCase = true) -> "E_TLS" to msg
      causes.any { it is UnknownHostException || it is ConnectException || it is NoRouteToHostException } ->
        "E_CONNECTION" to "Could not connect: $msg"
      causes.any { it is SendFailedException } -> "E_SEND" to "Send failed: $msg"
      e is MessagingException && e.message?.startsWith("Could not connect") == true ->
        "E_CONNECTION" to msg
      e is MessagingException -> "E_SEND" to msg
      else -> "E_UNKNOWN" to msg
    }
  }

  private class SmtpException(val code: String, message: String) : Exception(message)

  /** FileDataSource with an explicit content type (activation's guessing is poor on Android). */
  private class TypedFileDataSource(
    private val file: File,
    private val type: String,
    private val displayName: String
  ) : DataSource {
    override fun getInputStream(): InputStream = FileInputStream(file)
    override fun getOutputStream(): OutputStream = throw IOException("read-only")
    override fun getContentType(): String = type
    override fun getName(): String = displayName
  }

  companion object {
    const val NAME = NativeSmtpMailerNextSpec.NAME
  }
}
