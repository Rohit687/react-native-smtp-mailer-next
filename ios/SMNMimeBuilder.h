#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Builds an RFC 5322 / MIME message from the normalized JS options.
/// The output is 7-bit ASCII (all bodies base64), CRLF line endings,
/// dot-stuffed and terminated with CRLF, ready for the SMTP DATA command.
@interface SMNMimeBuilder : NSObject

/// Returns nil and sets `error` (E_ATTACHMENT / E_INVALID_OPTIONS) on failure.
+ (nullable NSData *)buildMessageFromOptions:(NSDictionary *)options
                                   messageId:(NSString *_Nullable *_Nonnull)messageId
                                       error:(NSError **)error;

@end

NS_ASSUME_NONNULL_END
