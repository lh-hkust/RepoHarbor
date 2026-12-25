use sea_orm::entity::prelude::*;

use crate::platform::account::SecretString;

/// One row of `platform_accounts`. The token is a [`SecretString`], so even
/// the generated `ActiveModel` prints `***` in its place.
#[derive(Clone, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "platform_accounts")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: String,
    pub platform: String,
    pub remote_id: i64,
    pub login: String,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
    /// The kind of identity, `user` or `organization`, as the platform
    /// reported it.
    pub account_type: String,
    pub token: SecretString,
    pub created_at: String,
    pub updated_at: String,
    pub last_verified_at: Option<String>,
    /// When the OAuth access token expires, as an ISO-8601 UTC timestamp.
    /// `None` for classic OAuth apps whose tokens never expire. Stored for
    /// a future automatic-refresh step; not yet used at runtime.
    pub oauth_expires_at: Option<String>,
    /// A refresh token for obtaining a new access token. `None` when the
    /// token endpoint did not issue one. Stored for a future
    /// automatic-refresh step; not yet used at runtime.
    pub oauth_refresh_token: Option<SecretString>,
}

/// Prints every column except the token, which appears as `***`.
impl std::fmt::Debug for Model {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Model")
            .field("id", &self.id)
            .field("platform", &self.platform)
            .field("remote_id", &self.remote_id)
            .field("login", &self.login)
            .field("display_name", &self.display_name)
            .field("avatar_url", &self.avatar_url)
            .field("profile_url", &self.profile_url)
            .field("account_type", &self.account_type)
            .field("token", &"***")
            .field("created_at", &self.created_at)
            .field("updated_at", &self.updated_at)
            .field("last_verified_at", &self.last_verified_at)
            .field("oauth_expires_at", &self.oauth_expires_at)
            .field(
                "oauth_refresh_token",
                &self.oauth_refresh_token.as_ref().map(|_| "***"),
            )
            .finish()
    }
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
