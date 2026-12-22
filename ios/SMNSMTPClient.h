#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Error domain for all errors produced by SMNSMTPClient / SMNMimeBuilder.
extern NSString *const SMNErrorDomain;
/// userInfo key holding the JS error code string (E_AUTH, E_TLS, ...).
extern NSString *const SMNErrorCodeKey;

NSError *SMNMakeError(NSString *code, NSString *message);

typedef NS_ENUM(NSInteger, SMNSecurity) {
  SMNSecurityNone = 0,
  SMNSecuritySSL,
  SMNSecuritySTARTTLS,
};

/// A minimal, synchronous SMTP client (RFC 5321) built on NSURLSessionStreamTask.
/// All methods block; call them from a background queue.
@interface SMNSMTPClient : NSObject

- (instancetype)initWithHost:(NSString *)host
                        port:(NSInteger)port
                    security:(SMNSecurity)security
                     timeout:(NSTimeInterval)timeout
    allowInvalidCertificates:(BOOL)allowInvalidCertificates
              clientHostname:(NSString *)clientHostname NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;

/// Connects, reads the greeting, sends EHLO and performs STARTTLS if configured.
- (BOOL)connect:(NSError **)error;

/// Authenticates. `method` is one of auto | plain | login | xoauth2.
- (BOOL)authenticateWithUsername:(NSString *)username
                        password:(NSString *)password
                          method:(NSString *)method
                           error:(NSError **)error;

/// Sends one message. Returns the recipients the server accepted (all of them, or NO on any rejection).
- (BOOL)sendFrom:(NSString *)from
      recipients:(NSArray<NSString *> *)recipients
            data:(NSData *)data
           error:(NSError **)error;

/// Sends QUIT (best effort) and closes the connection.
- (void)close;

@end

NS_ASSUME_NONNULL_END
