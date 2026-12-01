package dev.reviewdesk.review;

import org.springframework.boot.SpringApplication;

public class TestReviewApiApplication {

	public static void main(String[] args) {
		SpringApplication.from(ReviewApiApplication::main).with(TestcontainersConfiguration.class).run(args);
	}

}
