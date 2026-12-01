package dev.reviewdesk.review;

import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Bean;
import org.testcontainers.mysql.MySQLContainer;
import org.testcontainers.utility.DockerImageName;

@TestConfiguration(proxyBeanMethods = false)
class TestcontainersConfiguration {

	/** MySQL for the tests, published on the loopback address only, never on every interface. */
	@Bean
	@ServiceConnection
	MySQLContainer mysqlContainer() {
		MySQLContainer mysql = new MySQLContainer(DockerImageName.parse("mysql:8.4"));
		mysql.withCreateContainerCmdModifier(cmd -> cmd.getHostConfig()
				.withPublishAllPorts(false)
				.withPortBindings(new PortBinding(Ports.Binding.bindIp("127.0.0.1"), ExposedPort.tcp(3306))));
		return mysql;
	}

}
